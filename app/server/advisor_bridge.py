"""Opt-in Shortlist ↔ Linq bridge. Neither account cookies nor documents cross it."""
import hmac
import os
from typing import Literal
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from sqlalchemy import select

import catalog
from accounts import CurrentUser
from storage import Application, DB, User

router = APIRouter()


class Progress(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slug: str
    stage: str


class Snapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")
    undergrad_major: str | None = None
    target_field: str | None = None
    gpa: float | None = Field(None, ge=0, le=4)
    applications: list[Progress] | None = Field(None, min_length=1, max_length=5)


Preference = Literal["countries", "fields", "budget", "major", "grades", "english", "intake"]
PROFILE_KEYS = {
    "countries": ("countries",), "fields": ("fields",), "budget": ("budget", "budget_currency"),
    "major": ("major",), "grades": ("gpa", "gpa_scale", "academic_grade", "honours"),
    "english": ("ielts", "toefl"), "intake": ("intake",),
}


class Pairing(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(pattern=r"^SL-[A-F0-9]{32}$")
    consent: StrictBool
    fields: Snapshot
    live: StrictBool = False
    preferences: list[Preference] = Field(default_factory=list, max_length=7)


def bridge_key():
    key = os.getenv("WORKSPACE_BRIDGE_KEY", "")
    return key if len(key) >= 32 else ""


def handle(user):
    identity = f"workspace:{user.id}:{user.created_at.isoformat()}"
    return hmac.digest(bridge_key().encode(), identity.encode(), "sha256").hex()


def advisor(user, method="GET", payload=None, command=None):
    origin = os.getenv("ADVISOR_ORIGIN", "").rstrip("/")
    if not origin:
        if method == "GET":
            return {"phone": None}
        raise HTTPException(503)
    headers = {}
    if bridge_key():
        headers = {"X-Workspace-Key": bridge_key(), "X-Workspace-Handle": handle(user)}
    try:
        with httpx.Client(trust_env=False, timeout=5) as client:
            path = "/api/sharing"
            if command:
                path += "/local?" + urlencode({"command": command})
            response = client.request(method, origin + path, json=payload, headers=headers)
            if response.status_code in (400, 403, 409):
                raise HTTPException(response.status_code)
            response.raise_for_status()
            result = response.json()
            if command:
                field = "code" if command == "LINK" else "reply"
                return {field: result[field]}
            if method == "GET":
                public_url = os.getenv("ADVISOR_PUBLIC_URL", origin).rstrip("/")
                return {"local": result.get("local", False), "phone": result["phone"], "url": public_url,
                        "linked": result.get("linked", False),
                        "live": result.get("live", False), "can_sync": result.get("can_sync", False),
                        "preferences": result.get("preferences", []),
                        "programs": result.get("programs", [])}
            return {"ok": True}
    except (httpx.HTTPError, ValueError, KeyError):
        raise HTTPException(503) from None


@router.get("/sharing")
def status(user: CurrentUser):
    return advisor(user)


class LocalCommand(BaseModel):
    command: Literal["LINK", "STATUS", "进度", "START"]


@router.post("/sharing/local")
def local(user: CurrentUser, body: LocalCommand):
    return advisor(user, "POST", command=body.command)


@router.delete("/sharing")
def disconnect(user: CurrentUser):
    if not bridge_key():
        raise HTTPException(503)
    return advisor(user, "DELETE")


def stage(app):
    if app.status in {"offer", "rejected", "withdrawn"}:
        return app.status
    if app.decision_status in {"offer", "rejected", "withdrawn"}:
        return app.decision_status
    if app.status == "interview" or app.interview_status in {"invited", "scheduled", "completed"}:
        return "interview"
    if app.submission_status in {"submitted", "confirmed"}:
        return "submitted"
    return app.status


@router.post("/sharing")
def pair(user: CurrentUser, grant: Pairing, db: DB):
    if not grant.consent:
        raise HTTPException(400)
    payload = grant.model_dump(exclude_none=True, exclude={"live", "preferences"})
    if grant.preferences:
        if not bridge_key():
            raise HTTPException(503)
        payload["preferences"] = {"owner": user.id, "keys": grant.preferences}
    if grant.live:
        if not bridge_key() or not grant.fields.applications:
            raise HTTPException(400)
        slugs = [item.slug for item in grant.fields.applications]
        rows = db.scalars(select(Application).where(
            Application.user_id == user.id, Application.slug.in_(slugs)
        )).all()
        if len(rows) != len(slugs):
            raise HTTPException(400)
        # The creation timestamp prevents a deleted application from being silently re-linked.
        payload["live"] = {"owner": user.id, "items": {
            str(row.id): row.created_at.isoformat() for row in rows
        }}
        payload["fields"]["applications"] = [{"slug": row.slug, "stage": stage(row)} for row in rows]
    return advisor(user, "POST", payload)


class Scope(BaseModel):
    owner: int
    items: dict[int, str] = Field(min_length=1, max_length=5)


def workspace_user(request: Request, owner: int, db: DB):
    key = bridge_key()
    if not key or not hmac.compare_digest(request.headers.get("x-workspace-key", ""), key):
        raise HTTPException(403)
    user = db.get(User, owner)
    if not user or not hmac.compare_digest(request.headers.get("x-workspace-handle", ""), handle(user)):
        raise HTTPException(403)
    return user


class PreferenceScope(BaseModel):
    model_config = ConfigDict(extra="forbid")
    owner: int
    keys: list[Preference] = Field(min_length=1, max_length=7)


@router.post("/internal/preferences")
def preferences(request: Request, scope: PreferenceScope, db: DB):
    profile = workspace_user(request, scope.owner, db).profile or {}
    selected = {k: profile[k] for group in scope.keys for k in PROFILE_KEYS[group]
                if profile.get(k) is not None}
    # Public catalog totals are independent of the student's budget.
    fees = {p["slug"]: [p["tuition"], p["tuition_currency"]] for p in catalog.list_programs()
            if p["tuition_basis"] == "total" and p["tuition_currency"] and p["tuition"]}
    if "budget" not in selected:
        selected.pop("budget_currency", None)
    return {"profile": selected, "fees": fees}


@router.post("/internal/progress")
def progress(request: Request, scope: Scope, db: DB):
    user = workspace_user(request, scope.owner, db)
    rows = db.scalars(select(Application).where(
        Application.user_id == user.id, Application.id.in_(scope.items)
    ))
    return [{"slug": row.slug, "stage": stage(row)} for row in rows
            if row.created_at.isoformat() == scope.items[row.id]]
