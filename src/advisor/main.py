"""HTTP surface. Every route the Linq playbook asks for lives here.

  GET  /                   companion page (no login): Text START button + live mirror
  GET  /api/health         200 + what is configured
  POST /webhooks/linq      inbound iMessage -> 200 at once, reply in the background
  GET  /api/turns          last 5 turns, redacted (public mirror)
  POST /api/brain          try the advisor from the web, no phone needed
  GET  /api/runtime        live model / latency badge (Nebius proof)
  POST /api/jobs/reminders deadline reminders on demand (token-protected); the app also runs them every 6 h
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import secrets
import time
from contextlib import asynccontextmanager
from html import escape
from pathlib import Path
from typing import Annotated, Literal

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

from . import brain, catalog, handoff, reminders, sharing, store, telemetry
from .config import settings
from .linq import LinqClient, parse_inbound, verify_webhook
from .privacy import redact, user_id
from .profile import Profile

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
log = logging.getLogger("advisor")

REMINDER_EVERY_S = 6 * 3600  # reminders.run() is idempotent per deadline and window, so repeats are safe


async def _reminder_loop() -> None:
    """Send due deadline reminders without needing an external cron service."""
    while True:
        try:
            sent = await reminders.run()
            if sent:
                log.info("deadline reminders sent: %d", sent)
        except Exception:  # noqa: BLE001 - a failed run must not stop later runs
            log.exception("deadline reminder run failed")
        await asyncio.sleep(REMINDER_EVERY_S)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Only the deployed advisor texts reminders; a local run with real Linq keys stays quiet unless REMINDER_LOOP=1.
    flag = os.environ.get("REMINDER_LOOP", "")
    on = flag == "1" or (flag != "0" and os.environ.get("RAILWAY_ENVIRONMENT_NAME") == "production")
    task = asyncio.create_task(_reminder_loop()) if settings.linq_enabled and on else None
    yield
    if task:
        task.cancel()


app = FastAPI(title="Shortlist", docs_url=None, redoc_url=None, lifespan=lifespan)
app.include_router(sharing.router)
STATIC = Path(__file__).parent / "static"

# Exact opt-out keywords Linq enforces (case-sensitive), plus "opt out" in any form.
OPT_OUT = {"STOP", "UNSUBSCRIBE", "OPTOUT", "CANCEL", "END", "QUIT"}


def is_opt_out(text: str) -> bool:
    t = text.strip()
    return t in OPT_OUT or t.upper() in OPT_OUT or t.lower().replace("-", " ").replace("  ", " ") == "opt out"


@app.post("/api/sharing/local")
async def local_pairing(request: Request, command: Literal["LINK", "STATUS", "进度", "START"]):
    """Loopback-only test channel. Never send, mirror, or count a Linq message."""
    handle = sharing.workspace_handle(request)
    if not (sharing.local_mode() and handle and request.client and request.client.host == "127.0.0.1"):
        raise HTTPException(404)
    uid = "local_" + handle
    if command == "LINK":
        return {"code": sharing.issue(uid)}
    shared = sharing.read(uid)
    if not shared:
        raise HTTPException(409)
    reply = await sharing.private_command(uid, command, shared)
    if reply is None:
        reply = (await brain.respond(uid, command, shared=shared)).bubbles[0]
    return {"reply": reply}


# ---- pages --------------------------------------------------------------

@app.get("/", response_class=HTMLResponse)
def home() -> str:
    html = (STATIC / "index.html").read_text()
    phone = settings.linq_phone or "+10000000000"
    slug = escape(settings.ms_project_slug)
    script = f'<script defer src="https://app.merryshipmas.com/u.js" data-project="{slug}"></script>' if slug else ""
    if settings.workspace_url:
        html = html.replace('href="/workspace/"', f'href="{escape(settings.workspace_url)}/"')
        demo = ('<a class="workspace" href="/workspace/"><span lang="en">Try without an account →</span>'
                '<span lang="zh">免登录体验 →</span></a>')
        html = html.replace('<footer lang="en">', demo + '<footer lang="en">')
    return (html.replace("{{PHONE}}", phone)
                .replace("{{PHONE_PRETTY}}", settings.linq_phone or "number coming soon")
                .replace("{{PHONE_ZH}}", settings.linq_phone or "（号码待开通）")
                .replace("{{MS_SCRIPT}}", script))


class WorkspaceFiles(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; base-uri 'none'; object-src 'none'; "
            "frame-ancestors 'none'; form-action 'none'"
        )
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cache-Control"] = "no-store"
        return response


app.mount("/workspace", WorkspaceFiles(directory=STATIC / "workspace", html=True), name="workspace")


Choice = Annotated[str, Field(min_length=1, max_length=80)]


class Preferences(BaseModel):
    field: list[Choice] = Field(default_factory=list, max_length=80)
    country: list[Choice] = Field(default_factory=list, max_length=80)
    gpa: float | None = Field(default=None, ge=0, le=4)
    budget: int | None = Field(default=None, gt=0)

    @field_validator("field", "country", mode="before")
    @classmethod
    def accept_single_choice(cls, value):
        if isinstance(value, str):
            return [value] if value else []
        return value


@app.post("/api/programs")
def programs(filters: Preferences) -> dict:
    profile = Profile(countries=filters.country, gpa=filters.gpa, budget_usd=filters.budget)
    return {
        "fields": catalog.fields_covered(),
        "countries": sorted({p.country for p in catalog.all_programs() if p.country}),
        "schools": sorted({p.school for p in catalog.all_programs()}),
        "matches": catalog.workspace_matches(profile, filters.field),
    }


@app.get("/api/health")
def health() -> dict:
    return {
        "ok": True,
        "linq": settings.linq_enabled,
        "llm": settings.llm_model if settings.llm_enabled else "rules-only",
        "programs": len(catalog.all_programs()),
        "fields": catalog.fields_covered(),
    }


# ---- iMessage -----------------------------------------------------------

async def handle_inbound(msg: dict) -> None:
    uid = user_id(msg["sender"])
    text = msg["text"]
    shared = sharing.read(uid)
    if not msg.get("direct") and not is_opt_out(text) and (
        shared or text.strip().upper() in {"LINK", "UNLINK", "STATUS", "进度", "CV", "RESUME", "简历"} or sharing.contains_code(text)
    ):
        return  # A missing group flag is insufficient for private replies.
    store.upsert_user(uid, "linq", msg["chat_id"])

    if is_opt_out(text):
        sharing.revoke(uid)
        store.set_opted_out(uid, True)
        if not shared:
            store.add_turn(uid, "user", text, redact(text))
        return  # Linq blocks sends to opted-out recipients; stay silent.
    store.set_opted_out(uid, False)  # any other inbound resumes the chat
    # Every real direct inbound counts as a user, linked or not. Only the hashed sender id leaves the server.
    asyncio.create_task(telemetry.ping_user(msg["sender"]))

    client = LinqClient()
    private_reply = await sharing.private_command(uid, text, shared)
    if private_reply is not None or shared is not None:
        # No pairing codes, shared data, or linked conversations in public turns or LLM history.
        bubbles = [private_reply] if private_reply else (await brain.respond(uid, text, shared=shared)).bubbles
        await client.send_bubbles(msg["chat_id"], bubbles)
        return
    await client.typing(msg["chat_id"])
    before = (store.last_llm_call() or {}).get("id")
    if code := handoff.code_in(text):
        # A one-time code from the web chat: never kept in turns, the mirror or model history.
        store.add_turn(uid, "user", handoff.hide(text), handoff.hide(text))
        reply = brain.resume_from_web(uid, handoff.claim(code)) if msg.get("direct") else \
            brain.Reply(["To move your list from the web, text that code in a one-to-one chat with me."])
    else:
        store.add_turn(uid, "user", text, redact(text))
        reply = await brain.respond(uid, text)
    used_llm = (store.last_llm_call() or {}).get("id") != before
    sent = await client.send_bubbles(msg["chat_id"], reply.bubbles[:1])
    if sent and "received_at" in msg:
        store.log_reply("linq", int((time.monotonic() - msg["received_at"]) * 1000), used_llm)
    if sent:
        sent += await client.send_bubbles(msg["chat_id"], reply.bubbles[1:])
    for b in sent:
        store.add_turn(uid, "advisor", b, redact(b, user=False))


@app.post("/webhooks/linq")
async def linq_webhook(request: Request, background: BackgroundTasks) -> dict:
    received_at = time.monotonic()
    body = await request.body()
    if not verify_webhook(settings.linq_webhook_secret, body, dict(request.headers)):
        raise HTTPException(401, "bad signature")
    event = json.loads(body)
    msg = parse_inbound(event)
    if msg and store.first_time_seen(msg["event_id"] or request.headers["webhook-id"]):
        msg["received_at"] = received_at
        background.add_task(handle_inbound, msg)
    return {"ok": True}  # answer Linq fast; the reply goes out in the background


# ---- judge-facing APIs --------------------------------------------------

@app.get("/api/turns")
def turns() -> dict:
    return {"turns": store.public_mirror(5)}


class BrainIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    session: str | None = Field(default=None, max_length=64)


@app.post("/api/brain")
async def brain_api(body: BrainIn) -> JSONResponse:
    if sharing.contains_code(body.text) or sharing.contains_code(body.session or ""):
        raise HTTPException(400, "Pair in the private workspace")
    session = body.session or secrets.token_hex(8)
    uid = "web_" + "".join(c for c in session if c.isalnum())[:32]
    store.upsert_user(uid, "web")
    store.add_turn(uid, "user", body.text, redact(body.text))
    reply = await brain.respond(uid, body.text)
    for b in reply.bubbles:
        store.add_turn(uid, "advisor", b, redact(b, user=False))
    return JSONResponse({"session": session, "replies": reply.bubbles, "runtime": store.last_llm_call(),
                         "handoff": _handoff(uid)})


def _handoff(uid: str) -> dict | None:
    """Once the web chat has a list, offer to move it to iMessage, where reminders can reach the student."""
    user = store.get_user(uid)
    if not (settings.linq_phone and user and json.loads(user["profile"]).get("shortlist")):
        return None
    code = handoff.issue(uid)
    return {"code": code, "phone": settings.linq_phone, "sms": f"sms:{settings.linq_phone}?&body=START%20{code}"}


@app.get("/api/runtime")
def runtime() -> dict:
    return {"provider": settings.llm_base_url if settings.llm_enabled else None, "last": store.last_llm_call(),
            "imessage_replies": store.reply_stats("linq")}


@app.post("/api/jobs/reminders")
async def reminders_job(authorization: str = Header(default="")) -> dict:
    if not settings.jobs_token or authorization != f"Bearer {settings.jobs_token}":
        raise HTTPException(401)
    return {"sent": await reminders.run()}
