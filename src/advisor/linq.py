"""Linq Partner API v3: verify inbound webhooks, send replies, show typing.

We reply by chat_id, so the app never needs to store a phone number.
Docs: https://docs.linqapp.com/channel/imessage/llms.txt
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import time

import httpx

from .config import settings

log = logging.getLogger("advisor.linq")

REPLAY_WINDOW_SECONDS = 300  # Standard Webhooks: reject events older than 5 minutes


def verify_webhook(secret: str, body: bytes, headers: dict[str, str], now: float | None = None) -> bool:
    """Standard Webhooks signature check over '{id}.{timestamp}.{raw body}'."""
    h = {k.lower(): v for k, v in headers.items()}
    msg_id, ts, sig_header = h.get("webhook-id"), h.get("webhook-timestamp"), h.get("webhook-signature")
    if not (secret and msg_id and ts and sig_header):
        return False
    try:
        if abs((now or time.time()) - int(ts)) > REPLAY_WINDOW_SECONDS:
            return False
    except ValueError:
        return False
    key = base64.b64decode(secret.removeprefix("whsec_"))
    signed = f"{msg_id}.{ts}.".encode() + body
    expected = base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest()).decode()
    return any(
        part.startswith("v1,") and hmac.compare_digest(expected, part[3:])
        for part in sig_header.split(" ")
    )


def parse_inbound(event: dict) -> dict | None:
    """Pull what we need from a message.received event (webhook version 2026-02-03).

    Returns None for anything that is not an inbound 1:1 text message.
    """
    if event.get("event_type") != "message.received":
        return None
    data = event.get("data") or {}
    chat = data.get("chat") or {}
    if chat.get("is_group"):
        return None
    sender = (data.get("sender_handle") or {}).get("handle")
    text = "\n".join(
        p.get("value", "") for p in data.get("parts") or [] if p.get("type") == "text"
    ).strip()
    if not (sender and chat.get("id") and text):
        return None
    return {"event_id": event.get("event_id"), "chat_id": chat["id"], "sender": sender, "text": text,
            "direct": chat.get("is_group") is False}


class LinqClient:
    def __init__(self, api_key: str | None = None, base_url: str | None = None):
        self._client = httpx.AsyncClient(
            base_url=base_url or settings.linq_base_url,
            headers={"Authorization": f"Bearer {api_key or settings.linq_api_key}"},
            timeout=10,
        )

    async def typing(self, chat_id: str) -> None:
        try:
            await self._client.post(f"/chats/{chat_id}/typing")
        except httpx.HTTPError as exc:  # cosmetic; never block a reply on it
            log.warning("typing indicator failed: %s", type(exc).__name__)

    async def send_text(self, chat_id: str, text: str) -> bool:
        """Send one bubble. Returns False on failure (incl. 2024 opted-out: never retry)."""
        r = await self._client.post(
            f"/chats/{chat_id}/messages", json={"message": {"parts": [{"type": "text", "value": text}]}}
        )
        if r.status_code >= 400:
            log.error("send failed %s", r.status_code)
            return False
        return True

    async def send_bubbles(self, chat_id: str, bubbles: list[str]) -> list[str]:
        """Send each bubble as its own message (Linq rejects consecutive text parts).

        Returns the bubbles that actually went out.
        """
        sent = []
        for b in bubbles:
            if not await self.send_text(chat_id, b):
                break
            sent.append(b)
        return sent
