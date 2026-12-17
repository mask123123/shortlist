"""Web -> iMessage handoff.

Someone who tried Shortlist in the web chat taps "Keep this list in iMessage": Messages opens with
"START K7M2QX9P". That one-time code moves the web profile (field, GPA, countries, budget, list; no contact
details) into the iMessage chat, where deadline reminders can reach them. Codes are stored hashed, single use,
and expire after a day.
"""
from __future__ import annotations

import hashlib
import re
import secrets
import time

from . import store

ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"  # no 0/O, 1/I/L: easy to read and retype
LENGTH = 8
TTL_S = 24 * 3600
_MESSAGE = re.compile(rf"(?i)^\s*start\s+([{ALPHABET}]{{{LENGTH}}})\s*$")

def _digest(code: str) -> str:
    return hashlib.sha256(code.upper().encode()).hexdigest()


def issue(web_uid: str) -> str:
    """A fresh code for this web session; any older one stops working."""
    code = ""
    while not any(c.isdigit() for c in code):  # a digit tells a code from a word ("START STRENGTH")
        code = "".join(secrets.choice(ALPHABET) for _ in range(LENGTH))
    now = int(time.time())
    with store._lock, store.db() as db:
        db.execute("DELETE FROM handoff_codes WHERE expires<=? OR uid=?", (now, web_uid))
        db.execute("INSERT INTO handoff_codes VALUES (?,?,?)", (web_uid, _digest(code), now + TTL_S))
    return code


def code_in(text: str) -> str | None:
    """'START K7M2QX9P' -> 'K7M2QX9P'. Plain START, or START plus a word, is not a code."""
    m = _MESSAGE.match(text)
    return m.group(1).upper() if m and any(c.isdigit() for c in m.group(1)) else None


def claim(code: str) -> str | None:
    """The web session behind a live code, used up on the way out; None if unknown or expired."""
    with store._lock, store.db() as db:
        row = db.execute("DELETE FROM handoff_codes WHERE digest=? AND expires>? RETURNING uid",
                         (_digest(code), int(time.time()))).fetchone()
    return row["uid"] if row else None


def hide(text: str) -> str:
    """What the turn log and public mirror keep of a handoff message."""
    return "START (list from the web)"
