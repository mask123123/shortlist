"""HTTP surface. Every route the Linq playbook asks for lives here.

  GET  /                   companion page (no login): Text START button + live mirror
  GET  /materials          local, filename-only review (no uploads or analytics)
  GET  /api/health         200 + what is configured
  POST /webhooks/linq      inbound iMessage -> 200 at once, reply in the background
  GET  /api/turns          last 5 turns, redacted (public mirror)
  POST /api/brain          try the advisor from the web, no phone needed
  GET  /api/runtime        live model / latency badge (Nebius proof)
  POST /api/jobs/reminders daily deadline reminders (token-protected)
"""
from __future__ import annotations

import asyncio
import json
import logging
import secrets
import time
from pathlib import Path

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from pydantic import BaseModel, Field

from . import brain, catalog, reminders, store, telemetry
from .config import settings
from .linq import LinqClient, parse_inbound, verify_webhook
from .privacy import redact, user_id

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
log = logging.getLogger("advisor")

app = FastAPI(title="Shortlist", docs_url=None, redoc_url=None)
STATIC = Path(__file__).parent / "static"

# Exact opt-out keywords Linq enforces (case-sensitive), plus "opt out" in any form.
OPT_OUT = {"STOP", "UNSUBSCRIBE", "OPTOUT", "CANCEL", "END", "QUIT"}


def is_opt_out(text: str) -> bool:
    t = text.strip()
    return t in OPT_OUT or t.upper() in OPT_OUT or t.lower().replace("-", " ").replace("  ", " ") == "opt out"


# ---- pages --------------------------------------------------------------

@app.get("/", response_class=HTMLResponse)
def home() -> str:
    html = (STATIC / "index.html").read_text()
    phone = settings.linq_phone or "+10000000000"
    return (html.replace("{{PHONE}}", phone)
                .replace("{{PHONE_PRETTY}}", settings.linq_phone or "number coming soon")
                .replace("{{MS_SLUG}}", settings.ms_project_slug or ""))


# Serve only these three files. Keep this document separate from the mirror, chat and site counter.
@app.get("/materials")
def materials() -> FileResponse:
    return FileResponse(STATIC / "materials.html", media_type="text/html", headers={
        "Content-Security-Policy": (
            "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; "
            "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        ),
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    })


@app.get("/materials.mjs")
def materials_script() -> FileResponse:
    return FileResponse(STATIC / "materials.mjs", media_type="text/javascript")


@app.get("/materials.css")
def materials_style() -> FileResponse:
    return FileResponse(STATIC / "materials.css", media_type="text/css")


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
    store.upsert_user(uid, "linq", msg["chat_id"])
    text = msg["text"]
    asyncio.create_task(telemetry.ping_user(msg["sender"]))

    if is_opt_out(text):
        store.set_opted_out(uid, True)
        store.add_turn(uid, "user", text, redact(text))
        return  # Linq blocks sends to opted-out recipients; stay silent.
    store.set_opted_out(uid, False)  # any other inbound resumes the chat

    client = LinqClient()
    await client.typing(msg["chat_id"])
    store.add_turn(uid, "user", text, redact(text))
    before = (store.last_llm_call() or {}).get("id")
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
    if msg and store.first_time_seen(msg["event_id"]):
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
    session = body.session or secrets.token_hex(8)
    uid = "web_" + "".join(c for c in session if c.isalnum())[:32]
    store.upsert_user(uid, "web")
    store.add_turn(uid, "user", body.text, redact(body.text))
    reply = await brain.respond(uid, body.text)
    for b in reply.bubbles:
        store.add_turn(uid, "advisor", b, redact(b, user=False))
    return JSONResponse({"session": session, "replies": reply.bubbles, "runtime": store.last_llm_call()})


@app.get("/api/runtime")
def runtime() -> dict:
    return {"provider": settings.llm_base_url if settings.llm_enabled else None, "last": store.last_llm_call(),
            "imessage_replies": store.reply_stats("linq")}


@app.post("/api/jobs/reminders")
async def reminders_job(authorization: str = Header(default="")) -> dict:
    if not settings.jobs_token or authorization != f"Bearer {settings.jobs_token}":
        raise HTTPException(401)
    return {"sent": await reminders.run()}
