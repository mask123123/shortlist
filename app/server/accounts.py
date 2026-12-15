"""Invitation-gated sign-up and revocable opaque browser sessions."""

import hashlib
import hmac
import os
import secrets
from collections import deque
from datetime import timedelta
from ipaddress import ip_address
from threading import Lock
from time import monotonic, time
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError

from storage import DB, IntegrationGrant, Login, User, now

router = APIRouter(prefix="/auth")
COOKIE = "shortlist_session"
TTL = timedelta(days=14)
hasher = PasswordHasher()


class Credentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class Registration(Credentials):
    invite_code: str = Field(min_length=1, max_length=512)
    name: str = Field(default="", max_length=150)


class AuthLimiter:
    """Small single-worker guard. Use ingress rate limits for distributed deployments."""

    def __init__(self):
        self.lock = Lock()
        self.attempts = {}

    def check(self, address):
        with self.lock:
            stamp = monotonic()
            if len(self.attempts) >= 4096:
                self.attempts = {k: v for k, v in self.attempts.items() if v and v[-1] > stamp - 60}
                if len(self.attempts) >= 4096 and address not in self.attempts:
                    raise HTTPException(429, "请求过于频繁，请稍后再试")
            queue = self.attempts.setdefault(address, deque())
            while queue and queue[0] <= stamp - 60:
                queue.popleft()
            if len(queue) >= 15:
                raise HTTPException(429, "请求过于频繁，请稍后再试")
            queue.append(stamp)
            return address, stamp

    def release(self, address, stamp):
        # Credit back successful attempts without clearing other clients' failures.
        with self.lock:
            queue = self.attempts.get(address)
            if queue and stamp in queue:
                queue.remove(stamp)
                if not queue:
                    self.attempts.pop(address, None)


def limit(request: Request):
    address = request.client.host if request.client else "local"
    key = os.getenv("AUTH_PROXY_KEY", "")
    if key or os.getenv("RAILWAY_ENVIRONMENT_ID"):
        if len(key) < 32:
            raise HTTPException(503, "认证代理未配置")
        raw = request.headers.get("x-shortlist-client-ip", "")
        signature = request.headers.get("x-shortlist-ip-signature", "")
        expected = hmac.digest(key.encode(), raw.encode(), "sha256").hex()
        if not secrets.compare_digest(signature.encode(), expected.encode()) or "%" in raw:
            raise HTTPException(403, "无法验证访客地址")
        try:
            ip = ip_address(raw)
        except ValueError:
            raise HTTPException(403, "无法验证访客地址") from None
        address = str(getattr(ip, "ipv4_mapped", None) or ip)
    request.state.auth_attempt = request.app.state.limiter.check(address)


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def require_user(request: Request, db: DB):
    token = request.cookies.get(COOKIE)
    user = None
    if token:
        user = db.scalar(
            select(User).join(Login).where(Login.token_hash == digest(token), Login.expires_at > now())
        )
    expected = request.headers.get("x-shortlist-user")
    if user is None or (expected is not None and expected != str(user.id)):
        raise HTTPException(401, "会话已变更，请重新登录")
    return user


CurrentUser = Annotated[User, Depends(require_user)]


def public_user(user):
    return {"id": user.id, "email": user.email, "name": user.name}


def issue_session(db, user, request, response):
    token = secrets.token_urlsafe(32)
    old_token = request.cookies.get(COOKIE, "")
    db.execute(
        delete(Login).where((Login.expires_at <= now()) | (Login.token_hash == digest(old_token)))
    )
    db.add(Login(user_id=user.id, token_hash=digest(token), expires_at=now() + TTL))
    db.commit()
    request.app.state.limiter.release(*request.state.auth_attempt)
    response.set_cookie(
        COOKIE,
        token,
        max_age=int(TTL.total_seconds()),
        httponly=True,
        secure=request.app.state.secure_cookie,
        samesite="lax",
        path="/",
    )
    return public_user(user)


@router.post("/register", dependencies=[Depends(limit)])
def register(body: Registration, request: Request, response: Response, db: DB):
    code = request.app.state.invite_code
    if not valid_invite(code, body.email, body.invite_code):
        raise HTTPException(403, "邀请码不正确或注册未开放")
    user = User(
        email=body.email.casefold(), name=body.name.strip(), password_hash=hasher.hash(body.password)
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "该邮箱已注册") from None
    return issue_session(db, user, request, response)


@router.post("/login", dependencies=[Depends(limit)])
def login(body: Credentials, request: Request, response: Response, db: DB):
    user = db.scalar(select(User).where(User.email == body.email.casefold()))
    try:
        hasher.verify(user.password_hash if user else request.app.state.dummy_hash, body.password)
    except VerificationError:
        raise HTTPException(401, "邮箱或密码错误") from None
    if user is None:
        raise HTTPException(401, "邮箱或密码错误")
    if hasher.check_needs_rehash(user.password_hash):
        user.password_hash = hasher.hash(body.password)
    return issue_session(db, user, request, response)


@router.get("/me")
def me(user: CurrentUser):
    return public_user(user)


@router.post("/logout")
def logout(request: Request, response: Response, db: DB):
    # A different tab may already have signed into another account using the same cookie jar.
    if request.headers.get("x-shortlist-user") is not None:
        require_user(request, db)
    db.execute(delete(Login).where(Login.token_hash == digest(request.cookies.get(COOKIE, ""))))
    db.commit()
    response.delete_cookie(
        COOKIE, path="/", httponly=True, secure=request.app.state.secure_cookie, samesite="lax"
    )
    return {"ok": True}


def signed_invite(key, email, expiry):
    """An email-scoped invitation. The code carries no email address or shared registration key."""

    if len(key) < 32:
        raise ValueError("Set a separate signing key of at least 32 characters")
    message = f"shortlist.invite.v1/{email.casefold()}/{expiry}".encode()
    mac = hmac.digest(key.encode(), message, "sha256").hex()
    return f"sl1.{expiry}.{mac}"


def valid_invite(shared, email, provided):
    key = os.getenv("INVITE_SIGNING_KEY", "")
    if os.getenv("ALLOW_SHARED_INVITE", "true").lower() in {"1", "true"} and shared:
        if secrets.compare_digest(shared.encode(), provided.encode()):
            return True
    if len(key) < 32:
        return False
    parts = provided.split(".")
    if len(parts) != 3 or not parts[1].isascii() or not parts[1].isdigit() or len(parts[1]) > 12:
        return False
    expiry = int(parts[1])
    if expiry <= time():
        return False
    return secrets.compare_digest(signed_invite(key, email, expiry).encode(), provided.encode())


class PasswordChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current: str = Field(min_length=8, max_length=128)
    replacement: str = Field(min_length=12, max_length=128)


@router.post("/password", dependencies=[Depends(limit)])
def change_password(
    body: PasswordChange, request: Request, response: Response, db: DB, user: CurrentUser
):
    try:
        hasher.verify(user.password_hash, body.current)
    except VerificationError:
        raise HTTPException(403, "当前密码不正确") from None
    if body.replacement == body.current:
        raise HTTPException(422, "请设置不同的新密码")
    changed = db.execute(
        update(User)
        .where(User.id == user.id, User.password_hash == user.password_hash)
        .values(password_hash=hasher.hash(body.replacement))
    )
    if changed.rowcount != 1:
        raise HTTPException(409, "凭据已更新，请重新登录")
    db.execute(delete(Login).where(Login.user_id == user.id))
    db.execute(
        update(IntegrationGrant)
        .where(IntegrationGrant.user_id == user.id, IntegrationGrant.revoked_at.is_(None))
        .values(revoked_at=now())
    )
    return issue_session(db, user, request, response)


if __name__ == "__main__":
    import argparse
    from pydantic import TypeAdapter, ValidationError

    parser = argparse.ArgumentParser(description="在服务端签发单个邮箱的限时内测邀请码，不发送邮件")
    parser.add_argument("--hours", type=int, default=24, choices=range(1, 169), metavar="1-168")
    args = parser.parse_args()
    key = os.getenv("INVITE_SIGNING_KEY", "")
    if len(key) < 32:
        parser.error("请先配置 INVITE_SIGNING_KEY 并重启服务")
    try:
        email = TypeAdapter(EmailStr).validate_python(input("请输入受邀邮箱  ").strip())
    except (EOFError, ValidationError):
        parser.error("请输入有效邮箱")
    print(signed_invite(key, email, int(time()) + args.hours * 3600))
