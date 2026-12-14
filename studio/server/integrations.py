"""A closed set of local MCP actions. A login grants access, only a bearer can use it."""

from datetime import date, timedelta
import re
import secrets
from typing import Annotated, Literal

from fastapi import APIRouter, Body, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from sqlalchemy import func, select

from accounts import CurrentUser, digest
from catalog import get_program, list_programs
from storage import DB, Favorite, IntegrationAudit, IntegrationGrant, Task, now

router = APIRouter(prefix="/integrations", tags=["integrations"])


class Options(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    hours: Literal[1, 24, 168] = 24
    favorite_write: StrictBool = False
    task_write: StrictBool = False


def display(grant):
    return {
        "id": grant.id,
        "favorite_write": grant.favorite_write,
        "task_write": grant.task_write,
        "created_at": grant.created_at.isoformat() + "Z",
        "expires_at": grant.expires_at.isoformat() + "Z",
        "state": (
            "revoked" if grant.revoked_at else "expired" if grant.expires_at <= now() else "active"
        ),
    }


def audit(db, grant, action, result="ok"):
    # No arguments, secrets, student content or IP addresses in the audit table.
    db.add(IntegrationAudit(grant_id=grant.id, action=action, result=result))
    db.commit()


@router.get("")
def dashboard(db: DB, user: CurrentUser):
    rows = db.scalars(
        select(IntegrationGrant)
        .where(IntegrationGrant.user_id == user.id)
        .order_by(IntegrationGrant.revoked_at.is_not(None), IntegrationGrant.expires_at.desc())
        .limit(30)
    )
    history = db.scalars(
        select(IntegrationAudit)
        .join(IntegrationGrant)
        .where(IntegrationGrant.user_id == user.id)
        .order_by(IntegrationAudit.id.desc())
        .limit(20)
    )
    return {
        "grants": [display(row) for row in rows],
        "events": [
            {
                "id": e.id,
                "grant_id": e.grant_id,
                "action": e.action,
                "result": e.result,
                "created_at": e.created_at.isoformat() + "Z",
            }
            for e in history
        ],
    }


@router.post("")
def create_grant(body: Options, db: DB, user: CurrentUser):
    active = db.scalar(
        select(func.count())
        .select_from(IntegrationGrant)
        .where(
            IntegrationGrant.user_id == user.id,
            IntegrationGrant.revoked_at.is_(None),
            IntegrationGrant.expires_at > now(),
        )
    )
    if active >= 10:
        raise HTTPException(409, "最多保留 10 个有效连接，请先撤销不再使用的连接。")
    token = "slm_" + secrets.token_urlsafe(32)
    grant = IntegrationGrant(
        token_hash=digest(token),
        user_id=user.id,
        expires_at=now() + timedelta(hours=body.hours),
        favorite_write=body.favorite_write,
        task_write=body.task_write,
    )
    db.add(grant)
    db.flush()
    audit(db, grant, "issue")
    return {"token": token, "grant": display(grant)}


@router.delete("/{grant_id}")
def revoke(grant_id: int, db: DB, user: CurrentUser):
    grant = db.scalar(
        select(IntegrationGrant)
        .where(IntegrationGrant.id == grant_id, IntegrationGrant.user_id == user.id)
        .with_for_update()
    )
    if not grant:
        raise HTTPException(404, "未找到该连接")
    if not grant.revoked_at:
        grant.revoked_at = now()
        audit(db, grant, "revoke")
    return {"ok": True}


class Action(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Read(Action):
    action: Literal["capabilities", "summary", "list_favorites"]


class Search(Action):
    action: Literal["search_programs"]
    query: str = Field(min_length=1, max_length=80)


class Save(Action):
    action: Literal["add_favorite"]
    slug: str = Field(min_length=1, max_length=255, pattern=r"^[a-zA-Z0-9_-]+$")


class Todo(Action):
    action: Literal["create_task"]
    title: str = Field(min_length=1, max_length=160)
    due_date: date | None = None


def brief(program):
    return {k: program[k] for k in ("slug", "school", "name", "field", "country", "status")}


@router.post("/mcp/call")
def call(
    body: Annotated[Read | Search | Save | Todo, Body(discriminator="action")],
    request: Request,
    db: DB,
):
    bearer = re.fullmatch(
        r"Bearer (slm_[A-Za-z0-9_-]{43})", request.headers.get("authorization", "")
    )
    invalid = HTTPException(401, "连接未授权、已撤销或已过期")
    if not bearer:
        raise invalid
    grant = db.scalar(
        select(IntegrationGrant)
        .where(IntegrationGrant.token_hash == digest(bearer.group(1)))
        .with_for_update()
    )
    if not grant:
        raise invalid
    action = body.action
    if grant.revoked_at or grant.expires_at <= now():
        audit(db, grant, action, "revoked" if grant.revoked_at else "expired")
        raise invalid
    if (isinstance(body, Save) and not grant.favorite_write) or (
        isinstance(body, Todo) and not grant.task_write
    ):
        audit(db, grant, action, "denied")
        raise HTTPException(403, "未授权此操作，请在设置中检查权限")

    owner = grant.user_id
    favorites = select(Favorite.slug).where(Favorite.user_id == owner)
    if action == "capabilities":
        result = {"favorite_write": grant.favorite_write, "task_write": grant.task_write}
    elif action == "summary":
        result = {
            "favorites": db.scalar(select(func.count()).select_from(favorites.subquery())),
            "pending_tasks": db.scalar(
                select(func.count())
                .select_from(Task)
                .where(Task.user_id == owner, Task.done.is_(False))
            ),
        }
    elif action == "list_favorites":
        slugs = set(db.scalars(favorites))
        result = {"programs": [brief(p) for p in list_programs() if p["slug"] in slugs]}
    elif isinstance(body, Search):
        query = body.query.casefold()
        result = {
            "programs": [
                brief(p) for p in list_programs() if query in " ".join(brief(p).values()).casefold()
            ][:12]
        }
    elif isinstance(body, Save):
        if not get_program(body.slug):
            audit(db, grant, action, "not_found")
            raise HTTPException(404, "未找到该项目")
        if not db.scalar(favorites.where(Favorite.slug == body.slug)):
            db.add(Favorite(user_id=owner, slug=body.slug))
        result = {"saved": True, "slug": body.slug}
    elif isinstance(body, Todo):
        task = Task(user_id=owner, title=body.title, due_date=body.due_date)
        db.add(task)
        db.flush()
        result = {"created": True, "id": task.id}
    else:
        raise HTTPException(403, "操作未获授权")
    audit(db, grant, action)
    return result
