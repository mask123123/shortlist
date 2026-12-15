"""Run from server/ with uvicorn main:app."""

import asyncio
import os
import secrets
from contextlib import asynccontextmanager, suppress
from http.cookies import SimpleCookie
from pathlib import Path

from alembic import command
from alembic.config import Config
from fastapi import FastAPI, Request
from starlette.background import BackgroundTask
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm.exc import StaleDataError

import accounts
import advisor_bridge
import coaching
import community
import inbox
import integrations
import local_github
import local_mailbox
import programs
import records
import workspace
import scheduler
from storage import DB, database_engine, database_url

PREFIX = "/api/v1"


class AdmissionControl:
    """Keep synchronous database dependencies out of the worker pool until a slot is available."""

    def __init__(self, app, active=12, capacity=2048, wait_seconds=12):
        self.app = app
        self.slots = asyncio.Semaphore(active)
        self.capacity = capacity
        self.wait_seconds = wait_seconds
        self.pending = 0

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def busy():
            response = JSONResponse(
                {"detail": "当前请求较多，请稍后重试"},
                503,
                headers={"Retry-After": "2", "Cache-Control": "no-store"},
            )
            await response(scope, receive, send)

        if self.pending >= self.capacity:
            return await busy()
        self.pending += 1
        try:
            try:
                async with asyncio.timeout(self.wait_seconds):
                    await self.slots.acquire()
            except TimeoutError:
                return await busy()
            try:
                # Hold through ASGI teardown, including the SQLAlchemy session finalizer.
                await self.app(scope, receive, send)
            finally:
                self.slots.release()
        finally:
            self.pending -= 1


def create_app(url=None):
    engine = database_engine(url or database_url())

    @asynccontextmanager
    async def lifespan(api):
        if engine.dialect.name == "sqlite":
            # Use the same revision history for local installations and production.
            config = Config(str(Path(__file__).resolve().with_name("alembic.ini")))
            with engine.begin() as connection:
                config.attributes["connection"] = connection
                command.upgrade(config, "head")
        local_worker = None
        if engine.dialect.name == "sqlite" and engine.url.database not in ("", None, ":memory:"):
            local_worker = asyncio.create_task(scheduler.local_loop(engine))
        try:
            yield
        finally:
            if local_worker is not None:
                local_worker.cancel()
                with suppress(asyncio.CancelledError):
                    await local_worker
            if getattr(api.state, "mailbox", None):
                api.state.mailbox.clear()
            coaching.forget_personal(api.state)
            engine.dispose()

    api = FastAPI(title="Shortlist", version="1.0", lifespan=lifespan)
    api.state.engine = engine
    api.state.limiter = accounts.AuthLimiter()
    api.state.invite_code = os.getenv("INVITE_CODE", "")
    api.state.secure_cookie = os.getenv("COOKIE_SECURE", "false").lower() in {"true", "1", "yes"}
    api.state.dummy_hash = accounts.hasher.hash(secrets.token_urlsafe())
    origins = os.getenv("ALLOWED_ORIGINS", "http://localhost:18377,http://127.0.0.1:18377")
    allowed = {o.strip().rstrip("/") for o in origins.split(",") if o.strip() and o.strip() != "*"}
    api.add_middleware(
        CORSMiddleware,
        allow_origins=sorted(allowed),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type"],
    )

    @api.middleware("http")
    async def protect(request: Request, call_next):
        if request.method in {"POST", "PUT", "DELETE", "PATCH"}:
            origin = request.headers.get("origin")
            if origin and origin not in allowed and origin != str(request.base_url).rstrip("/"):
                return JSONResponse({"detail": "来源未获授权"}, 403)
            length = request.headers.get("content-length", "0")
            limit = inbox.MAX_MAIL if request.url.path == PREFIX + "/inbox/import" else 512 * 1024
            if len(length) > 10 or not length.isdigit() or int(length) > limit:
                return JSONResponse({"detail": "请求内容过大"}, 413)
        response = await call_next(request)
        if (
            engine.dialect.name == "sqlite"
            and response.status_code == 200
            and request.url.path in {PREFIX + "/auth/login", PREFIX + "/auth/me"}
        ):
            if request.method == "POST":
                cookie = SimpleCookie(response.headers.get("set-cookie", "")).get(accounts.COOKIE)
                token = cookie.value if cookie else None
            else:
                token = request.cookies.get(accounts.COOKIE)
            if token:
                response.background = BackgroundTask(
                    scheduler.resume_for_session, engine, accounts.digest(token)
                )
        if (
            response.status_code == 200
            and request.method == "POST"
            and request.url.path
            in {PREFIX + "/auth/" + name for name in ("register", "login", "password", "logout")}
            and (mailbox := local_mailbox.local(request))
        ):
            old_session = accounts.digest(request.cookies.get(accounts.COOKIE, ""))
            mailbox.forget(old_session)
            coaching.forget_personal(api.state, old_session)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    api.add_middleware(AdmissionControl)

    @api.exception_handler(RequestValidationError)
    async def safe_validation_error(request, exc):
        # FastAPI's default 422 body echoes invalid input, including plaintext credentials.
        field = (exc.errors()[0].get("loc") or [""])[-1]
        messages = {
            "password": "密码长度应为 8 至 128 个字符",
            "email": "请输入有效邮箱地址",
            "invite_code": "请输入有效邀请码",
            "sha256": "文件摘要格式不正确",
        }
        return JSONResponse({"detail": messages.get(field, "请检查输入字段和格式")}, 422)

    @api.exception_handler(StaleDataError)
    @api.exception_handler(IntegrityError)
    async def conflict(request, exc):
        return JSONResponse({"detail": "记录已发生变化，请刷新后重试"}, 409)

    @api.get(PREFIX + "/health")
    def health(db: DB):
        db.execute(text("SELECT id FROM users LIMIT 0"))
        return {"ok": True, "status": "ok"}

    for module in (
        community,
        scheduler,
        accounts,
        advisor_bridge,
        programs,
        workspace,
        records,
        inbox,
        coaching,
        integrations,
        local_github,
        local_mailbox,
    ):
        api.include_router(module.router, prefix=PREFIX)
    return api


app = create_app()
