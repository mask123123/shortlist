"""One-way, opt-in sharing from an unlocked workspace to a verified Linq sender."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Literal

import httpx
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


def local_mode() -> bool:
    return bool(os.getenv("SHORTLIST_LOCAL_PAIRING") == "1" and not settings.linq_enabled
                and re.fullmatch("[0-9a-fA-F]{64}", settings.share_key))


def workspace_handle(request: Request) -> str | None:
    key = os.getenv("WORKSPACE_BRIDGE_KEY", "")
    handle = request.headers.get("x-workspace-handle", "")
    if (len(key) >= 32 and re.fullmatch("[0-9a-f]{64}", handle)
            and secrets.compare_digest(request.headers.get("x-workspace-key", "").encode(), key.encode())):
        return handle
    return None


@router.get("/api/sharing")
def status(request: Request) -> dict:
    result = {"phone": settings.linq_phone if available() else None}
    if handle := workspace_handle(request):
        with store._lock:
            row = store.db().execute("SELECT uid FROM workspace_links WHERE handle=?", (handle,)).fetchone()
            linked = read(row["uid"]) if row else None
        fields = linked.fields if linked else {}
        result.update(local=local_mode(), linked=bool(row), live="live" in fields,
                      can_sync=bool(os.getenv("WORKSPACE_API_ORIGIN")),
                      preferences=fields.get("preferences", {}).get("keys", []),
                      programs=[a["slug"] for a in fields.get("applications", [])])
    return result


@router.delete("/api/sharing")
def disconnect(request: Request) -> dict:
    handle = workspace_handle(request)
    if not handle:
        raise HTTPException(403)
    with store._lock:
        row = store.db().execute("SELECT uid FROM workspace_links WHERE handle=?", (handle,)).fetchone()
        if row:
            revoke(row["uid"])
    return {"ok": True}


class ApplicationStage(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    slug: str = Field(min_length=1, max_length=100)
    stage: Literal["draft", "preparing", "submitted", "interview", "offer", "rejected", "withdrawn"]


STAGES_ZH = {"draft": "草稿", "preparing": "准备中", "submitted": "已提交", "interview": "面试中",
             "offer": "已录取", "rejected": "未录取", "withdrawn": "已撤回"}


class SharedFields(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    undergrad_major: str | None = Field(None, min_length=1, max_length=100)
    gpa: float | None = Field(None, ge=0, le=4)
    target_field: str | None = Field(None, min_length=1, max_length=80)
    applications: list[ApplicationStage] | None = Field(None, min_length=1, max_length=5)
    cv_summary: str | None = Field(None, min_length=1, max_length=800)


class LiveScope(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    owner: int
    items: dict[str, str] = Field(min_length=1, max_length=5)


class PreferenceScope(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    owner: int
    keys: list[Literal["countries", "fields", "budget", "major", "grades", "english", "intake"]] = Field(
        min_length=1, max_length=7
    )


class Grant(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    code: str = Field(pattern=r"^SL-[A-F0-9]{32}$")
    consent: bool
    fields: SharedFields
    live: LiveScope | None = None
    preferences: PreferenceScope | None = None


def digest(code: str) -> str:
    return hashlib.sha256(code.encode()).hexdigest()


def revoke(uid: str) -> None:
    with store._lock, store.db() as db:
        db.execute("DELETE FROM pairing_codes WHERE uid=?", (uid,))
        db.execute("DELETE FROM workspace_links WHERE uid=?", (uid,))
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
    if not available() and not (local_mode() and workspace_handle(request)):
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
    if (not grant.consent or not (fields or grant.preferences)
            or (grant.fields.target_field and grant.fields.target_field not in catalog.fields_covered())):
        raise HTTPException(400, "Check the selected fields")
    if grant.fields.applications:
        slugs = {row.slug for row in grant.fields.applications}
        if len(slugs) != len(grant.fields.applications) or not all(catalog.by_slug(s) for s in slugs):
            raise HTTPException(400, "Check the selected programs")
    # Free text is user-reviewed. Reject common contact details and document numbers as a second check.
    if any(contains_code(value) or re.search(r"(?i)@|https?://|(?:\d[ .()+-]*){7}|\b[A-Za-z]{1,3}\d{6,}\b", value)
           for value in fields.values() if isinstance(value, str)):
        raise HTTPException(400, "Remove contact details or identifiers")
    if grant.fields.applications:
        fields["snapshot_date"] = datetime.now(timezone.utc).date().isoformat()
    handle = workspace_handle(request)
    if grant.preferences:
        if not (handle and os.getenv("WORKSPACE_API_ORIGIN")):
            raise HTTPException(403)
        fields["preferences"] = grant.preferences.model_dump()
        fields["handle"] = handle
    if grant.live:
        if not (handle and grant.fields.applications and os.getenv("WORKSPACE_API_ORIGIN")):
            raise HTTPException(403)
        fields["live"] = grant.live.model_dump()
        fields["handle"] = handle
    with store._lock, store.db() as db:
        row = db.execute("DELETE FROM pairing_codes WHERE digest=? AND expires>? RETURNING uid",
                         (digest(grant.code), int(time.time()))).fetchone()
        if not row:
            raise HTTPException(403, "Invalid or expired code")
        uid = row["uid"]
        if local_mode() and uid != "local_" + handle:
            raise HTTPException(403)
        if not local_mode() and uid.startswith("local_"):
            raise HTTPException(403)
        if handle:
            existing = db.execute("SELECT uid FROM workspace_links WHERE handle=?", (handle,)).fetchone()
            if existing and existing["uid"] != uid:
                raise HTTPException(409, "Disconnect the previous account first")
        db.execute("DELETE FROM workspace_links WHERE uid=?", (uid,))
        if handle:
            db.execute("INSERT INTO workspace_links VALUES (?,?)", (handle, uid))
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
    defaults: dict = field(default_factory=dict)
    fees: dict = field(default_factory=dict)

    async def pull(self, endpoint: str, scope: dict):
        origin = os.getenv("WORKSPACE_API_ORIGIN", "").rstrip("/")
        headers = {"X-Workspace-Key": os.getenv("WORKSPACE_BRIDGE_KEY", ""),
                   "X-Workspace-Handle": self.fields["handle"]}
        async with httpx.AsyncClient(timeout=4, trust_env=False) as client:
            result = await client.post(origin + "/api/v1/internal/" + endpoint, json=scope, headers=headers)
            result.raise_for_status()
        current = read(self.uid)
        if not current or current.sealed != self.sealed:
            raise ValueError("Sharing changed")
        return result.json()

    async def load_preferences(self) -> bool:
        scope = self.fields["preferences"]
        try:
            data = await self.pull("preferences", scope)
            self.defaults = preference_defaults(scope["keys"], data["profile"])
            self.fees = data["fees"]
            if any(currency not in catalog.RATES or not isinstance(amount, (float, int))
                   for amount, currency in self.fees.values()):
                return False
            return True
        except (httpx.HTTPError, ValueError, TypeError, KeyError):
            return False

    def save(self, chat: dict) -> None:
        # Never bring back a revoked grant or overwrite a newer consent snapshot.
        # Live values belong to the App. Persist only chat overrides and navigation.
        chat = {k: v for k, v in chat.items() if k not in self.defaults or v != self.defaults[k]}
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
    if available() or (local_mode() and uid.startswith("local_")):
        try:
            data = AESGCM(bytes.fromhex(settings.share_key)).decrypt(sealed[:12], sealed[12:], uid.encode())
            return Linked(uid, sealed, **json.loads(data))
        except (InvalidTag, ValueError):
            pass
    # Fail closed. A missing key must never turn a private conversation into a public one.
    return Linked(uid, sealed, {}, {})


def contains_code(text: str) -> bool:
    return bool(re.search(r"SL-[A-F0-9]{10,}", text, re.IGNORECASE))


def preference_defaults(keys: list[str], data: dict) -> dict:
    def safe(value: str) -> str:
        if (not value.strip() or len(value) > 100 or contains_code(value)
                or re.search(r"(?i)@|https?://|(?:\d[ .()+-]*){7}|[\r\n]", value)):
            raise ValueError("Invalid profile text")
        return value.strip()

    defaults = {}
    if "countries" in keys:
        defaults["countries"] = [safe(c) for c in data.get("countries", [])]
    if "fields" in keys:
        targets = [safe(t) for t in data.get("fields", [])]
        defaults.update(target_fields=targets, target_field=targets[0] if targets else None)
    if "major" in keys:
        defaults["undergrad_major"] = safe(data["major"]) if data.get("major") else None
    if "intake" in keys:
        defaults["intake"] = safe(data["intake"]) if data.get("intake") else None
    if "grades" in keys:
        score, scale = data.get("gpa"), data.get("gpa_scale")
        grade = data.get("academic_grade") or data.get("honours")
        if score is not None:
            grade = f"{score:g}/{scale:g}" if scale else f"Grade {score:g}"
        defaults.update(gpa=score if scale == 4 else None,
                        original_grade=None if score is not None and scale == 4 else grade)
    if "english" in keys:
        defaults["english_test"] = " / ".join(
            f"{test.upper()} {data[test]:g}" for test in ("ielts", "toefl") if data.get(test) is not None
        ) or None
    if "budget" in keys:
        defaults.update(budget_usd=None, budget_label=None)
        if data.get("budget") is not None:
            amount, currency = data["budget"], data["budget_currency"].upper()
            defaults.update(budget_usd=catalog.to_usd(amount, currency),
                            budget_label=f"tuition ≤ {currency} {amount:,.2f}".rstrip("0").rstrip("."))
    return defaults


async def private_command(uid: str, text: str, shared: Linked | None) -> str | None:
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
    if cmd in {"STATUS", "进度"}:
        zh = cmd == "进度"
        if not shared or not shared.fields.get("applications"):
            return "还没有共享项目。发送 LINK 后在 Shortlist 设置里选择项目。" if zh else (
                "No shared applications. Text LINK, then select programs in Shortlist settings.")
        rows = shared.fields["applications"]
        live = shared.fields.get("live")
        if live:
            try:
                allowed = {row["slug"] for row in rows}
                current = await shared.pull("progress", live)
                rows = [ApplicationStage.model_validate(a).model_dump() for a in current]
                rows = [row for row in rows if row["slug"] in allowed]
            except (httpx.HTTPError, ValueError, TypeError):
                return "暂时无法读取最新进度，请稍后重试。" if zh else "Live progress unavailable. Try again later."
            if not rows:
                return "已共享的项目已移除。" if zh else "Shared applications have been removed."
            lines = ["Shortlist · 当前进度" if zh else "Shortlist · Current progress"]
        else:
            title = "Shortlist 进度快照" if zh else "Shortlist snapshot"
            lines = [f"{title} · {shared.fields['snapshot_date']} UTC"]
        for row in rows:
            if p := catalog.by_slug(row["slug"]):
                stage = STAGES_ZH[row["stage"]] if zh else row["stage"].capitalize()
                lines.append(f"{p.school} · {p.name} — {stage}")
        lines.append("发送 UNLINK 撤销共享。" if zh else "Text UNLINK to revoke sharing.")
        return "\n".join(lines)
    if cmd in {"CV", "简历", "RESUME"}:
        return (shared and shared.fields.get("cv_summary")) or "No CV summary shared. Send LINK to pair your profile."
    return None
