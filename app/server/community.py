"""Opt-in aggregates, with private bookmarks kept entirely apart from student reports."""

from datetime import datetime
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit
import os
import re

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator
from sqlalchemy import select, func
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from accounts import CurrentUser
from programs import program_or_404
from storage import DB, Application, ProgressSignal
from catalog import LOCAL

router = APIRouter(prefix="/community", tags=["community"])
MIN_REPORTS = 3
MAX_EXPORT = 256 * 1024


class Milestone(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slug: str = Field(max_length=128)
    intake: int = Field(ge=2024, le=2050)
    month: str = Field(pattern=r"^20[0-9]{2}-(0[1-9]|1[0-2])$")
    kind: Literal["submitted", "interview", "offer", "rejected", "waitlist"]

    @field_validator("month")
    @classmethod
    def past_month(cls, value):
        if value > datetime.now(LOCAL).strftime("%Y-%m"):
            raise ValueError("Future date")
        return value


class Signal(Milestone):
    source: Literal["self", "xiaohongshu"] = "self"
    url: str = Field("", max_length=500)
    share: StrictBool = False


def clean_url(raw):
    # Never resolve a short link. Its code may identify a share.
    try:
        url = urlsplit(raw)
        host = url.netloc.lower().removeprefix("www.")
        if url.scheme == "https" and host == "xiaohongshu.com":
            match = re.fullmatch(r"/(?:explore|discovery/item)/([a-zA-Z0-9_-]{2,128})/?", url.path)
            if match:
                return "https://www.xiaohongshu.com/explore/" + match[1]
        if url.scheme == "https" and host == "xhslink.com":
            if re.fullmatch(r"/(?:[a-zA-Z]/)?[a-zA-Z0-9_-]{2,128}/?", url.path):
                return "https://xhslink.com" + url.path.rstrip("/")
    except ValueError:
        pass
    raise HTTPException(422, "仅接受小红书的 HTTPS 笔记链接或分享短链")


class Note(Milestone):
    url: str = Field(max_length=500)


class Feed(BaseModel):
    model_config = ConfigDict(extra="forbid")
    notes: list[Note] = Field(max_length=50)


class ImportBatch(Feed):
    notes: list[Note] = Field(min_length=1, max_length=50)


@router.get("/xhs/source")
def authorized_export(user: CurrentUser, intake: int):
    """Optional operator-supplied, authorized metadata. Never read a client-supplied path."""
    configured = os.environ.get("SHORTLIST_XHS_FEED_FILE")
    if not configured:
        return {"configured": False, "notes": []}
    try:
        path = Path(configured)
        if not path.is_absolute() or not path.is_file() or path.is_symlink():
            raise ValueError
        with path.open("rb") as stream:
            data = stream.read(MAX_EXPORT + 1)
        if len(data) > MAX_EXPORT:
            raise ValueError
        batch = Feed.model_validate_json(data)
        for note in batch.notes:
            # The deployment feed is shared. It must contain canonical public
            # note IDs only, never short share codes, tracking fields or text.
            if note.url != clean_url(note.url) or not note.url.startswith("https://www.xiaohongshu.com/"):
                raise ValueError
            program_or_404(note.slug)
    except (OSError, HTTPException, ValueError):
        raise HTTPException(503, "授权数据源暂不可用") from None
    return {"configured": True, "notes": [n for n in batch.notes if n.intake == intake]}


@router.post("/xhs/import")
def import_notes(body: ImportBatch, user: CurrentUser, db: DB):
    """Validate everything first. A repeated import never overwrites a reviewed month."""
    rows = []
    for note in body.notes:
        program_or_404(note.slug)
        rows.append(
            dict(
                **note.model_dump(exclude={"url"}),
                url=clean_url(note.url),
                user_id=user.id,
                source="xiaohongshu",
                share=False,
            )
        )
    insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else pg_insert
    statement = insert(ProgressSignal).values(rows).on_conflict_do_nothing(
        index_elements=["user_id", "slug", "intake", "kind", "url"]
    )
    count = len(db.scalars(statement.returning(ProgressSignal.id)).all())
    db.commit()
    return {"saved": count, "duplicates": len(rows) - count}


def display(row):
    return {
        k: getattr(row, k) for k in ("id", "slug", "intake", "month", "kind", "source", "url", "share")
    }


@router.get("")
def list_progress(user: CurrentUser, db: DB, intake: int = 2027):
    mine = list(
        db.scalars(
            select(ProgressSignal)
            .where(ProgressSignal.user_id == user.id, ProgressSignal.intake == intake)
            .order_by(ProgressSignal.month.desc(), ProgressSignal.id.desc())
        )
    )
    group = (ProgressSignal.slug, ProgressSignal.month, ProgressSignal.kind)
    count = func.count(func.distinct(ProgressSignal.user_id))
    summary = db.execute(
        select(*group, count)
        .where(
            ProgressSignal.intake == intake,
            ProgressSignal.share.is_(True),
            ProgressSignal.source == "self",
        )
        .group_by(*group)
        .having(count >= MIN_REPORTS)
        .order_by(ProgressSignal.month.desc(), ProgressSignal.slug)
    )
    return dict(
        minimum=MIN_REPORTS,
        mine=[display(r) for r in mine],
        groups=[dict(slug=s, month=m, kind=k, count=n) for s, m, k, n in summary],
    )


@router.post("")
def save(body: Signal, user: CurrentUser, db: DB):
    program_or_404(body.slug)
    if body.share and body.source != "self":
        raise HTTPException(422, "外部线索只能私存")
    if body.source == "self" and body.url:
        raise HTTPException(422, "本人进度无需外部链接")
    if body.share and not db.scalar(
        select(Application.id).where(Application.user_id == user.id, Application.slug == body.slug)
    ):
        raise HTTPException(422, "只有自己的申请项目可以参与汇总")
    url = clean_url(body.url) if body.source == "xiaohongshu" else ""
    row = db.scalar(
        select(ProgressSignal).where(
            ProgressSignal.user_id == user.id,
            ProgressSignal.slug == body.slug,
            ProgressSignal.intake == body.intake,
            ProgressSignal.kind == body.kind,
            ProgressSignal.url == url,
        )
    )
    if not row:
        row = ProgressSignal(
            user_id=user.id,
            slug=body.slug,
            intake=body.intake,
            source=body.source,
            kind=body.kind,
            url=url,
        )
        db.add(row)
    row.share = body.share
    row.month = body.month
    db.commit()
    return display(row)


@router.delete("/{signal_id}")
def remove(signal_id: int, user: CurrentUser, db: DB):
    row = db.scalar(
        select(ProgressSignal).where(ProgressSignal.user_id == user.id, ProgressSignal.id == signal_id)
    )
    if not row:
        raise HTTPException(404, "记录不存在")
    db.delete(row)
    db.commit()
    return {"ok": True}
