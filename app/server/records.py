"""Private records. No route sends invitations, accepts offers or transmits essay text."""

from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from sqlalchemy import select

from accounts import CurrentUser
from storage import (
    DB,
    Application,
    Document,
    Essay,
    EssayRevision,
    Memory,
    Offer,
    Recommender,
    Task,
)
from workspace import DeadlineReview, Input, owned

router = APIRouter()


class EditRecommender(Input):
    application_id: int = Field(0, gt=0)
    name: str = Field("", min_length=1, max_length=255)
    email: EmailStr | Literal[""] = ""
    status: Literal["planned", "invited", "submitted", "received"] = "planned"
    deadline: date | None = None
    notes: str = ""


class NewRecommender(EditRecommender):
    application_id: int = Field(gt=0)
    name: str = Field(min_length=1, max_length=255)


class EditOffer(Input):
    application_id: int = Field(0, gt=0)
    kind: Literal["conditional", "unconditional", "formal", "verbal"] = "conditional"
    status: Literal["pending", "accepted", "declined", "expired", "review"] = "pending"
    deadline: date | None = None
    deposit: Decimal | None = Field(None, ge=0, max_digits=16, decimal_places=2)
    currency: str = Field("", max_length=10)
    conditions: str = ""
    notes: str = ""

    @field_validator("deposit", mode="before")
    @classmethod
    def blank_amount(cls, value):
        return None if value == "" else value


class NewOffer(EditOffer):
    application_id: int = Field(gt=0)


class EditNote(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field("", min_length=1, max_length=500)
    application_id: int | None = Field(None, gt=0)
    content: str = Field("", max_length=150000)

    @field_validator("title")
    @classmethod
    def check_title(cls, value):
        if not value.strip():
            raise ValueError("请输入标题")
        return value.strip()


class EditEssay(EditNote):
    type: str = Field("PS", min_length=1, max_length=80)


class UpdateEssay(EditEssay):
    version: int | None = Field(None, gt=0)


class NewEssay(EditEssay):
    source_document_id: int | None = Field(None, gt=0)
    title: str = Field(min_length=1, max_length=500)


class EditMemory(EditNote):
    category: str = Field("general", min_length=1, max_length=80)


class NewMemory(EditMemory):
    title: str = Field(min_length=1, max_length=500)


def public(row):
    result = {}
    for column in row.__table__.columns:
        if column.name in ("user_id", "essay_id"):
            continue
        value = getattr(row, column.name)
        if isinstance(value, datetime):
            value = value.isoformat() + "Z"
        elif isinstance(value, Decimal):
            value = float(value)
        result[column.name] = value
    return result


def commit_record(db, row):
    if isinstance(row, Essay) and (row in db.new or db.is_modified(row)):
        # SQLAlchemy's version counter checks for a concurrent editor during the flush.
        db.flush()
        db.add(
            EssayRevision(
                essay_id=row.id,
                version=row.version,
                title=row.title,
                content=row.content,
                type=row.type,
            )
        )
    db.commit()
    return public(row)


def register_records(path, model, create_schema, edit_schema):
    """All record types share the same user and application ownership checks."""

    @router.get(f"/{path}", name=f"list_{path}")
    def listing(db: DB, user: CurrentUser, application_id: int | None = None):
        query = select(model).where(model.user_id == user.id)
        if application_id is not None:
            query = query.where(model.application_id == application_id)
        return [
            public(row)
            for row in db.scalars(query.order_by(model.updated_at.desc(), model.id.desc()))
        ]

    @router.get(f"/{path}/{{item_id}}", name=f"get_{path}")
    def detail(item_id: int, db: DB, user: CurrentUser):
        return public(owned(db, user, model, item_id))

    @router.post(f"/{path}", name=f"create_{path}")
    def create(body: create_schema, db: DB, user: CurrentUser):
        if body.application_id:
            owned(db, user, Application, body.application_id)
        if model is Essay and body.source_document_id is not None:
            source = owned(db, user, Document, body.source_document_id)
            existing = db.scalar(
                select(Essay).where(Essay.user_id == user.id, Essay.source_document_id == source.id)
            )
            if existing:
                return public(existing)
        row = model(user_id=user.id, **body.model_dump())
        db.add(row)
        return commit_record(db, row)

    @router.patch(f"/{path}/{{item_id}}", name=f"update_{path}")
    def update(item_id: int, body: edit_schema, db: DB, user: CurrentUser):
        row = owned(db, user, model, item_id)
        if body.application_id:
            owned(db, user, Application, body.application_id)
        data = body.model_dump(exclude_unset=True)
        expected = data.pop("version", None)
        if expected is not None and row.version != expected:
            raise HTTPException(409, "文书已有新版本，请刷新后再保存")
        for key, value in data.items():
            setattr(row, key, value)
        return commit_record(db, row)

    @router.delete(f"/{path}/{{item_id}}", name=f"delete_{path}")
    def remove(item_id: int, db: DB, user: CurrentUser):
        db.delete(owned(db, user, model, item_id))
        db.commit()
        return {"ok": True}


register_records("recommenders", Recommender, NewRecommender, EditRecommender)
register_records("offers", Offer, NewOffer, EditOffer)
register_records("essays", Essay, NewEssay, UpdateEssay)
register_records("memories", Memory, NewMemory, EditMemory)


@router.get("/essays/{essay_id}/versions")
def versions(essay_id: int, db: DB, user: CurrentUser):
    row = owned(db, user, Essay, essay_id)
    query = select(EssayRevision).where(EssayRevision.essay_id == row.id)
    return [public(r) for r in db.scalars(query.order_by(EssayRevision.version.desc()))]


@router.get("/calendar")
def calendar(db: DB, user: CurrentUser, start: date | None = None, end: date | None = None):
    return calendar_entries(db, user, start, end)


def calendar_entries(db, user, start=None, end=None, reviews=None):
    if start and end and start > end:
        raise HTTPException(422, "结束日期不能早于开始日期")

    def scheduled(model, column):
        query = select(model).where(model.user_id == user.id, column.is_not(None))
        if start:
            query = query.where(column >= start)
        if end:
            within = column <= end
            # A stale date cannot determine whether a review belongs in today's digest.
            if reviews is not None and model is Task:
                within = within | (Task.source_key.like("favorite:%") & Task.done.is_(False))
            elif reviews is not None and model is Application:
                within = (
                    within
                    | Application.deadline_origin.is_(None)
                    | (Application.deadline_origin == "catalog")
                )
            query = query.where(within)
        return db.scalars(query)

    entries = []
    review = DeadlineReview(user)

    def add(kind, row, title, done, clock=None, status=None):
        entries.append(
            dict(
                kind=kind,
                id=row.id,
                application_id=row.id if kind == "application" else row.application_id,
                title=title,
                date=row.due_date if kind == "task" else row.deadline,
                time=clock,
                done=done,
                **(status or {}),
            )
        )

    for row in scheduled(Task, Task.due_date):
        status = review.task(row)
        if status:
            if reviews is not None:
                reviews.append(f"待复核 · {row.title} · {status['review_reason']}")
            continue
        if not end or row.due_date <= end:
            add(
                "task",
                row,
                row.title,
                row.done,
                row.due_time.strftime("%H:%M") if row.due_time else None,
            )
    for row in scheduled(Application, Application.deadline):
        program = review.program(row.slug) or {
            "school": row.school_name or "",
            "name": row.program_name or row.slug,
        }
        title = " · ".join([program.get("school", ""), program.get("name", row.slug)]).strip(" ·")
        done = row.submission_status != "draft" or row.status not in {"draft", "preparing"}
        status = review.application(row)
        if status["needs_review"]:
            if reviews is not None and not done:
                reviews.append(f"待复核 · {title} · {status['review_reason']}")
            if row.deadline_origin == "catalog":
                continue
        if end and row.deadline > end:
            continue
        clock = None
        if row.deadline_origin == "catalog":
            clock = next(
                (
                    d.get("time")
                    for d in program.get("deadlines", [])
                    if d.get("date") == row.deadline.isoformat()
                ),
                None,
            )
        add("application", row, title, done, clock, status)
    for row in scheduled(Recommender, Recommender.deadline):
        add("recommender", row, f"{row.name} · 推荐信", row.status in {"submitted", "received"})
    for row in scheduled(Offer, Offer.deadline):
        if row.status != "review" and row.kind != "verbal":
            add("offer", row, "录取回复截止", row.status != "pending")
    return sorted(
        entries, key=lambda item: (item["date"], item["time"] or "", item["kind"], item["id"])
    )
