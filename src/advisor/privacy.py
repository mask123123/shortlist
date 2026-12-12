"""Hashing and redaction. Raw phone numbers never leave this server or hit the DB."""
from __future__ import annotations

import hashlib
import hmac
import re

from .config import settings


def user_id(sender: str) -> str:
    """Stable internal ID for a phone/email handle: u_<24 hex>."""
    digest = hmac.new(settings.hash_secret.encode(), sender.strip().encode(), hashlib.sha256)
    return "u_" + digest.hexdigest()[:24]


def ms_person_id(sender: str) -> str:
    """Merry Shipmas telemetry ID, exactly as their snippet computes it."""
    msg = f"{settings.ms_project_id}:linq:{sender.strip()}".encode()
    return "u_" + hmac.new(settings.ms_ingest_key.encode(), msg, hashlib.sha256).hexdigest()[:24]


_PATTERNS = [
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "[email]"),
    (re.compile(r"(?<!\d)\+?\d(?:[\s().-]{0,2}\d){9,14}(?!\d)"), "[phone]"),  # 10-15 digits, not dates
]
_LINK = (re.compile(r"https?://\S+"), "[link]")
# "my name is X" / "I'm X Y" -> keep the phrase, hide the name
_NAME = (re.compile(r"(?i)\b(my name is|i am|i'm|i’m|this is)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)"), r"\1 [name]")


def redact(text: str, user: bool = True) -> str:
    """User messages: hide emails, phones, links and names. Advisor messages: only contact details
    (they quote official program links, which are public)."""
    for pattern, repl in _PATTERNS + ([_LINK, _NAME] if user else []):
        text = pattern.sub(repl, text)
    return text
