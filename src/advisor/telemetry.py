"""Count real users on the Merry Shipmas dashboard. Fire-and-forget: never blocks a reply."""
from __future__ import annotations

import logging

import httpx

from .config import settings
from .privacy import ms_person_id

log = logging.getLogger("advisor.telemetry")
ENDPOINT = "https://app.merryshipmas.com/api/v1/public/users"


async def ping_user(sender: str) -> None:
    """Call only for real inbound messages from people (not web demo, not tests)."""
    if not (settings.ms_project_id and settings.ms_ingest_key):
        return
    payload = {
        "project_id": settings.ms_project_id,
        "channel": "linq",
        "hashed_person_id": ms_person_id(sender),
    }
    try:
        async with httpx.AsyncClient(timeout=3, follow_redirects=False) as c:
            await c.post(ENDPOINT, json=payload, headers={"X-MS-Ingest-Key": settings.ms_ingest_key})
    except httpx.HTTPError as exc:
        log.warning("telemetry ping failed: %s", type(exc).__name__)
