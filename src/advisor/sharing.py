"""One-way, opt-in sharing from an unlocked workspace to a verified Linq sender."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import time
from dataclasses import dataclass

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from . import catalog, store
from .config import settings

router = APIRouter()
PAIR_TTL = 600


def available() -> bool:
    return bool(settings.linq_enabled and settings.linq_webhook_secret and settings.linq_phone
                and len(settings.hash_secret) >= 32 and settings.hash_secret != settings.share_key
                and re.fullmatch("[0-9a-fA-F]{64}", settings.share_key))


@router.get("/api/sharing")
def status() -> dict:
    return {"phone": settings.linq_phone if available() else None}


class SharedFields(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    undergrad_major: str | None = Field(None, min_length=1, max_length=100)
    gpa: float | None = Field(None, ge=0, le=4)
    target_field: str | None = Field(None, min_length=1, max_length=80)
    cv_summary: str | None = Field(None, min_length=1, max_length=800)


class Grant(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    code: str = Field(pattern=r"^SL-[A-F0-9]{32}$")
    consent: bool
    fields: SharedFields


def digest(code: str) -> str:
    return hashlib.sha256(code.encode()).hexdigest()


def revoke(uid: str) -> None:
    with store._lock, store.db() as db:
        db.execute("DELETE FROM pairing_codes WHERE uid=?", (uid,))
        db.execute("DELETE FROM shared_profiles WHERE uid=?", (uid,))


def issue(uid: str) -> str:
    code = "SL-" + secrets.token_hex(16).upper()
    now = int(time.time())
    with store._lock, store.db() as db:
        db.execute("DELETE FROM pairing_codes WHERE expires<=? OR uid=?", (now, uid))
        db.execute("INSERT INTO pairing_codes VALUES (?,?,?)", (uid, digest(code), now+PAIR_TTL))
    return code


@router.post("/api/sharing")
async def share(request: Request) -> dict:
    # Never send rejected fields or codes back in validation errors.
    if not available():
        raise HTTPException(503, "Sharing unavailable")
    if request.headers.get("content-type", "").split(";")[0] != "application/json":
        raise HTTPException(415)
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 16384:
            raise HTTPException(413)
        body.extend(chunk)
    try:
        grant = Grant.model_validate_json(body)
    except ValidationError:
        raise HTTPException(400, "Invalid sharing request") from None
    fields = grant.fields.model_dump(exclude_none=True)
    if not grant.consent or not fields or (grant.fields.target_field and
                                          grant.fields.target_field not in catalog.fields_covered()):
        raise HTTPException(400, "Check the selected fields")
    # Free text is user-reviewed. Reject common contact details and document numbers as a second check.
    if any(contains_code(value) or re.search(r"(?i)@|https?://|(?:\d[ .()+-]*){7}|\b[A-Za-z]{1,3}\d{6,}\b", value)
           for value in fields.values() if isinstance(value, str)):
        raise HTTPException(400, "Remove contact details or identifiers")
    with store._lock, store.db() as db:
        row = db.execute("DELETE FROM pairing_codes WHERE digest=? AND expires>? RETURNING uid",
                         (digest(grant.code), int(time.time()))).fetchone()
        if not row:
            raise HTTPException(403, "Invalid or expired code")
        uid = row["uid"]
        db.execute("INSERT OR REPLACE INTO shared_profiles VALUES (?,?,?)",
                   (uid, _seal(uid, fields, {}), int(time.time())))
    return {"ok": True}


def _seal(uid: str, fields: dict, chat: dict) -> bytes:
    nonce = os.urandom(12)
    data = json.dumps({"fields": fields, "chat": chat}).encode()
    return nonce + AESGCM(bytes.fromhex(settings.share_key)).encrypt(nonce, data, uid.encode())


@dataclass
class Linked:
    uid: str
    sealed: bytes
    fields: dict
    chat: dict

    def save(self, chat: dict) -> None:
        # Never bring back a revoked grant or overwrite a newer consent snapshot.
        updated = _seal(self.uid, self.fields, chat)
        with store._lock, store.db() as db:
            db.execute("UPDATE shared_profiles SET sealed=? WHERE uid=? AND sealed=?",
                       (updated, self.uid, self.sealed))
        self.sealed = updated


def read(uid: str) -> Linked | None:
    row = store.db().execute("SELECT sealed FROM shared_profiles WHERE uid=?", (uid,)).fetchone()
    if not row:
        return None
    sealed = row["sealed"]
    if available():
        try:
            data = AESGCM(bytes.fromhex(settings.share_key)).decrypt(sealed[:12], sealed[12:], uid.encode())
            return Linked(uid, sealed, **json.loads(data))
        except (InvalidTag, ValueError):
            pass
    # Fail closed. A missing key must never turn a private conversation into a public one.
    return Linked(uid, sealed, {}, {})


def contains_code(text: str) -> bool:
    return bool(re.search(r"SL-[A-F0-9]{10,}", text, re.IGNORECASE))


def private_command(uid: str, text: str, shared: Linked | None) -> str | None:
    cmd = text.strip().upper()
    if cmd == "UNLINK":
        revoke(uid)
        return "Sharing revoked. Your shared profile and pending code have been deleted."
    if cmd == "LINK":
        if not available():
            return "Profile sharing isn't configured on this server."
        return ("Enter this one-time code only in your own Shortlist profile within 10 minutes. "
                "Never forward it. Text UNLINK to revoke sharing.\n" + issue(uid))
    if contains_code(cmd):
        return "Enter the code in the workspace, not in chat."
    if shared and not shared.fields:
        return "Your shared profile is unavailable. Send UNLINK to delete it."
    if cmd in {"CV", "简历", "RESUME"}:
        return (shared and shared.fields.get("cv_summary")) or "No CV summary shared. Send LINK to pair your profile."
    return None
