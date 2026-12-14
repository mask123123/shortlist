"""Manual mailbox operations. Only the Mac runner supplies a LocalMailbox instance."""

import json
import re
import secrets
from contextlib import contextmanager
from dataclasses import dataclass, field
from threading import Lock, Timer
from time import monotonic
from typing import Annotated

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, SecretStr, StrictBool, ValidationError, field_validator

import accounts
import inbox
import mac_mail
from accounts import CurrentUser
from mac_keychain import KeychainError
from storage import DB, Login, now

router = APIRouter(prefix="/mailbox")
PREVIEW_TTL = 600
STALE = "预览已过期或邮箱内容已变化，请重新预览"


class MailInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Connect(MailInput):
    email: str
    authorization_code: SecretStr
    remember: StrictBool = False

    @field_validator("email")
    @classmethod
    def valid_email(cls, value):
        if not re.fullmatch(r"[a-zA-Z0-9._+-]{1,64}@(qq|163)\.com", value, re.ASCII | re.I):
            raise ValueError()
        return value.lower()

    @field_validator("authorization_code")
    @classmethod
    def valid_code(cls, value):
        if not re.fullmatch(r"[!-~]{6,128}", value.get_secret_value()):
            raise ValueError()
        return value


class Selection(MailInput):
    ids: list[Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{32}$")]] = Field(
        min_length=1, max_length=mac_mail.LIMIT
    )


@dataclass
class Active:
    owner: str
    expiry: Timer
    temporary: Connect | None = field(default=None, repr=False)
    preview: dict = field(default_factory=dict)
    validity: bytes = b""
    until: float = 0


class LocalMailbox:
    def __init__(self, workspace, keys=None):
        self.workspace = workspace
        self.keys = keys
        self.operation = Lock()
        self.lock = Lock()
        self.active = {}
        self.limiter = accounts.AuthLimiter()

    def forget(self, token):
        with self.lock:
            state = self.active.pop(token, None)
            if state:
                state.expiry.cancel()

    def clear(self):
        for token in list(self.active):
            self.forget(token)

    def state(self, request, db, user):
        token = accounts.digest(request.cookies[accounts.COOKIE])
        owner = accounts.digest(f"{self.workspace}/{user.id}/{user.created_at.isoformat()}/{user.email}")
        with self.lock:
            if token not in self.active:
                expiry = db.get(Login, token).expires_at
                timer = Timer(max(0, (expiry - now()).total_seconds()), self.forget, args=(token,))
                timer.daemon = True
                self.active[token] = Active(owner, timer)
                timer.start()
            return self.active[token]

    def credentials(self, state):
        if state.temporary or not self.keys:
            return state.temporary
        raw = self.keys.get(state.owner)
        if raw is None:
            return None
        try:
            connection = Connect.model_validate_json(raw)
            if connection.remember:
                return connection
        except ValidationError:
            pass
        raise KeychainError()

    def disconnect(self, owner):
        if self.keys:
            self.keys.delete(owner)
        with self.lock:
            for state in self.active.values():
                if state.owner == owner:
                    state.temporary = None
                    state.preview.clear()


def local(request):
    if getattr(request.app.state, "standalone", False):
        return getattr(request.app.state, "mailbox", None)
    return None


def status(service, credentials=None):
    return dict(
        available=bool(service),
        connected=bool(credentials),
        email=credentials.email if credentials else None,
        remembered=bool(credentials and credentials.remember),
        can_remember=bool(service and service.keys),
    )


@contextmanager
def operation(request, db, user):
    service = local(request)
    if not service:
        raise HTTPException(403, "仅限本机独立版")
    if not service.operation.acquire(blocking=False):
        raise HTTPException(429, "邮箱正在处理另一项操作，请稍后重试")
    try:
        state = service.state(request, db, user)
        # Return the database connection while waiting on IMAP or a Keychain prompt.
        db.commit()
        yield service, state
    except HTTPException:
        raise
    except KeychainError:
        raise HTTPException(503, "无法访问本机钥匙串，请解锁或允许访问后重试") from None
    except TimeoutError:
        raise HTTPException(502, "只读邮箱请求超时，请稍后重试") from None
    except Exception:
        # Provider exceptions can contain an entire LOGIN command or mailbox contents.
        raise HTTPException(502, "只读邮箱请求失败，请检查网络、IMAP 设置和客户端授权") from None
    finally:
        service.operation.release()


def connected(service, state):
    credentials = service.credentials(state)
    if not credentials:
        raise HTTPException(409, "邮箱未连接，请重新连接")
    return credentials


@router.get("")
def get_status(request: Request, db: DB, user: CurrentUser):
    if not local(request):
        return status(None)
    with operation(request, db, user) as (service, state):
        return status(service, service.credentials(state))


@router.post("/connect")
def connect(body: Connect, request: Request, db: DB, user: CurrentUser):
    with operation(request, db, user) as (service, state):
        if body.remember and not service.keys:
            raise KeychainError()
        if service.credentials(state):
            raise HTTPException(409, "请先断开当前邮箱")
        attempt = service.limiter.check("local")
        with mac_mail.session(body):
            pass
        accounts.require_user(request, db)
        service.limiter.release(*attempt)
        if body.remember:
            payload = json.dumps(
                dict(email=body.email, authorization_code=body.authorization_code.get_secret_value(), remember=True)
            ).encode()
            service.keys.save(state.owner, payload)
        else:
            state.temporary = body
        return status(service, body)


@router.delete("")
def disconnect(request: Request, db: DB, user: CurrentUser):
    with operation(request, db, user) as (service, state):
        service.disconnect(state.owner)
        return status(service)


@router.post("/preview")
def preview(body: MailInput, request: Request, db: DB, user: CurrentUser):
    with operation(request, db, user) as (service, state):
        credentials = connected(service, state)
        state.preview.clear()
        messages = []
        with mac_mail.session(credentials) as (mail, validity, _):
            for candidate, record in mac_mail.candidates(mail):
                identity = secrets.token_urlsafe(24)
                state.preview[identity] = candidate
                messages.append(dict(id=identity, **record))
        accounts.require_user(request, db)
        state.validity = validity
        state.until = monotonic() + PREVIEW_TTL
        return dict(messages=messages, days=mac_mail.DAYS, limit=mac_mail.LIMIT)


@router.post("/import")
def import_selected(body: Selection, request: Request, db: DB, user: CurrentUser):
    with operation(request, db, user) as (service, state):
        if len(set(body.ids)) != len(body.ids):
            raise HTTPException(422, "请勿重复选择同一封邮件")
        if state.until <= monotonic() or not set(body.ids) <= state.preview.keys():
            raise HTTPException(409, STALE)
        credentials = connected(service, state)
        imported = duplicates = total = 0
        with mac_mail.session(credentials) as (mail, validity, deadline):
            if validity != state.validity:
                state.preview.clear()
                raise HTTPException(409, STALE)
            for item in body.ids:
                candidate = state.preview[item]
                if monotonic() >= deadline:
                    break
                if total + candidate.size > mac_mail.MAX_DOWNLOAD:
                    continue
                total += candidate.size
                try:
                    parsed = mac_mail.read_selected(mail, candidate)
                except Exception:
                    # Stop on a broken stream. Previously saved rows can be safely retried.
                    break
                if parsed is None:
                    continue
                accounts.require_user(request, db)
                result = inbox.save_parsed(db, user, parsed)
                db.commit()
                if result["duplicate"]:
                    duplicates += 1
                else:
                    imported += 1
        return dict(imported=imported, duplicates=duplicates, failed=len(body.ids) - imported - duplicates)
