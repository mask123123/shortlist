"""User-owned application records and explicitly selected, immutable document versions."""

from datetime import date, time
import hashlib
from pathlib import Path
from uuid import uuid4
from typing import Literal
import re

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator
from sqlalchemy import func, select

from accounts import CurrentUser
from catalog.matching import applicable_cycle
from programs import program_or_404
from storage import DB, Application, Binding, Document, Task, now

router = APIRouter()
Status = Literal["draft", "preparing", "submitted", "interview", "offer", "rejected", "withdrawn"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, str_max_length=20000)

    @field_validator("deadline", "due_date", mode="before", check_fields=False)
    @classmethod
    def blank_date(cls, value):
        if value == "":
            return None
        if value is not None and (not isinstance(value, str) or len(value) != 10):
            raise ValueError("请输入 YYYY-MM-DD 日期")
        return value


class EditApplication(Input):
    status: Status = "draft"
    submission_status: Literal["draft", "submitted", "confirmed"] = "draft"
    materials_status: Literal["review", "pending", "partial", "complete"] = "pending"
    payment_status: Literal["review", "pending", "paid", "waived"] = "pending"
    interview_status: Literal["none", "invited", "scheduled", "completed"] = "none"
    decision_status: Literal[
        "verbal", "pending", "waitlisted", "offer", "rejected", "withdrawn"
    ] = "pending"
    application_number: str = Field("", max_length=128)
    deadline: date | None = None
    notes: str = ""


class NewApplication(EditApplication):
    slug: str = Field(min_length=1, max_length=255)


class ApplicationChanges(EditApplication):
    confirm_deadline: StrictBool = False


class EditTask(Input):
    application_id: int | None = Field(None, gt=0)
    title: str = Field(default="", min_length=1, max_length=500)
    due_date: date | None = None
    done: bool = False
    due_time: time | None = None
    kind: str = Field("task", min_length=1, max_length=80)
    notes: str = ""

    @field_validator("due_time", mode="before")
    @classmethod
    def local_clock(cls, value):
        if value in (None, ""):
            return None
        if not isinstance(value, str) or not re.fullmatch(r"[0-9]{2}:[0-9]{2}", value):
            raise ValueError("请输入 HH:MM 时间")
        return value


class TaskChanges(EditTask):
    confirm_deadline: StrictBool = False


class NewTask(EditTask):
    title: str = Field(min_length=1, max_length=500)


class NewDocument(Input):
    name: str = Field(min_length=1, max_length=255)
    type: str = Field(min_length=1, max_length=100)
    filename: str = Field(default="", max_length=255)
    notes: str = ""
    document_id: int | None = Field(None, gt=0)
    sha256: str | None = Field(None, pattern=r"^[0-9a-fA-F]{64}$")
    size: int | None = Field(None, ge=0, le=2**63 - 1)

    @field_validator("sha256")
    @classmethod
    def normalized_digest(cls, value):
        return value.lower() if value else None

    @field_validator("filename")
    @classmethod
    def basename(cls, value):
        return value.replace(chr(92), "/").rsplit("/", 1)[-1]


def owned(db, user, entity, item_id):
    row = db.scalar(select(entity).where(entity.id == item_id, entity.user_id == user.id))
    if row is None:
        raise HTTPException(404, "未找到该记录")
    return row


# Preserve the original project/date for deduplication, even after manual edits.
# Old keys have no suffix. New keys also remember the time (- means date only).
FAVORITE_KEY = re.compile(
    r"favorite:([^:@]+):([0-9]{4}-[0-9]{2}-[0-9]{2})(?:@(-|[0-9]{2}:[0-9]{2}|manual))?"
)


def deadline_reason(program, profile, original, clock=None):
    if not program:
        return "当前项目目录中找不到这项申请，请核对学校官网。"
    changed = set((program.get("monitor") or {}).get("changed") or [])
    if changed.intersection({"cycle", "deadlines"}) or any(
        e.get("field") in ("cycle", "deadlines") and e.get("status") == "changed"
        for e in program.get("evidence", ())
    ):
        return "学校官网的截止日期或入学季原文已变化，请重新核对。"
    if not applicable_cycle(program, profile):
        return "当前目标学位或入学季与该轮次不匹配，请核对适用批次。"
    if "deadlines" not in (program.get("verified_fields") or []):
        return "当前缺少已核实的截止日期依据，请查看学校官网。"
    # A past round can be overdue even after next_deadline has moved forward.
    rounds = [d for d in program.get("deadlines") or [] if d.get("date") == original]
    if not rounds:
        return "原日期已不在当前核实的申请轮次中，请核对新的截止日期。"
    if clock is not None and not any((d.get("time") or "-") == clock for d in rounds):
        return "该轮次的截止时刻已变化，请核对新的截止时间。"
    return None


class DeadlineReview:
    """One lazy, read-only catalog snapshot for a whole response. Never mutate stored dates."""

    def __init__(self, user):
        self.profile = user.profile
        self.programs = None

    def program(self, slug):
        if self.programs is None:
            # Use the same provider as reminder generation without an import cycle at startup.
            from inbox import list_programs

            self.programs = {p["slug"]: p for p in list_programs()}
        return self.programs.get(slug)

    def task(self, row):
        if row.done or not row.source_key or not row.due_date:
            return {}
        key = FAVORITE_KEY.fullmatch(row.source_key)
        if not key:
            return {}
        slug, original, clock = key.groups()
        if clock == "manual" or row.due_date.isoformat() != original:
            return {}
        stored = row.due_time.strftime("%H:%M") if row.due_time else None
        if clock and (stored or "-") != clock:
            return {}
        reason = deadline_reason(self.program(slug), self.profile, original, clock or stored or "-")
        if not reason:
            return {}
        return dict(
            needs_review=True,
            review_reason=reason,
            program_slug=slug,
            original_due_date=row.due_date,
            original_due_time=stored,
            due_date=None,
            due_time=None,
        )

    def application(self, row):
        origin = row.deadline_origin
        result = dict(
            deadline_origin=origin, needs_review=False, review_reason=None, original_deadline=None
        )
        if not row.deadline or origin == "manual":
            return result
        if origin == "catalog":
            reason = deadline_reason(self.program(row.slug), self.profile, row.deadline.isoformat())
            if not reason:
                return result
            result["deadline"] = None
        else:
            reason = "旧记录未标明日期来源，请核对后确认。"
        result.update(needs_review=True, review_reason=reason, original_deadline=row.deadline)
        return result


def task_json(t, review=None):
    result = dict(
        id=t.id,
        title=t.title,
        application_id=t.application_id,
        due_date=t.due_date,
        done=t.done,
        due_time=t.due_time.strftime("%H:%M") if t.due_time else None,
        kind=t.kind,
        notes=t.notes,
        created_at=t.created_at.isoformat() + "Z",
    )
    if review is not None:
        result.update(review.task(t))
    return result


def doc_json(d):
    return dict(
        id=d.id,
        name=d.name,
        type=d.type,
        version=d.version,
        group_id=d.group_id,
        filename=d.filename,
        notes=d.notes,
        size=d.size,
        sha256=d.sha256,
        created_at=d.created_at.isoformat() + "Z",
    )


def snapshot(db, user, rows):
    review = DeadlineReview(user)
    items = {
        a.id: dict(
            id=a.id,
            slug=a.slug,
            school_name=a.school_name,
            program_name=a.program_name,
            **{field: getattr(a, field) for field in EditApplication.model_fields}
            | review.application(a),
            created_at=a.created_at.isoformat() + "Z",
            updated_at=a.updated_at.isoformat() + "Z",
            tasks=[],
            documents=[],
        )
        for a in rows
    }
    if items:
        tasks = select(Task).where(Task.user_id == user.id, Task.application_id.in_(items.keys()))
        for task in db.scalars(tasks.order_by(Task.id)):
            items[task.application_id]["tasks"].append(task_json(task, review))
        docs = (
            select(Binding.application_id, Document)
            .join(Document)
            .where(Document.user_id == user.id, Binding.application_id.in_(items.keys()))
        )
        for key, doc in db.execute(docs.order_by(Document.id)):
            items[key]["documents"].append(doc_json(doc))
    return list(items.values())


@router.get("/applications")
def applications(db: DB, user: CurrentUser):
    rows = db.scalars(
        select(Application).where(Application.user_id == user.id).order_by(Application.id)
    )
    return snapshot(db, user, rows)


class PersonalApplication(Input):
    school_name: str = Field(min_length=1, max_length=160)
    program_name: str = Field(min_length=1, max_length=240)
    status: Status = "draft"


@router.post("/applications/personal")
def personal_application(body: PersonalApplication, db: DB, user: CurrentUser):
    # These rows never enter the shared catalog, match scores or the official checker.
    row = Application(user_id=user.id, slug="personal-" + uuid4().hex, **body.model_dump())
    db.add(row)
    db.commit()
    return snapshot(db, user, [row])[0]


@router.post("/applications")
def create_application(body: NewApplication, db: DB, user: CurrentUser):
    program = program_or_404(body.slug)
    row = db.scalar(
        select(Application).where(Application.user_id == user.id, Application.slug == body.slug)
    )
    if not row:
        data = body.model_dump()
        deadline = program.get("next_deadline")
        if "deadline" in body.model_fields_set:
            data["deadline_origin"] = "manual"
        elif deadline and not deadline_reason(program, user.profile, deadline):
            data["deadline"] = date.fromisoformat(deadline)
            data["deadline_origin"] = "catalog"
        row = Application(user_id=user.id, **data)
        db.add(row)
        db.commit()
    return snapshot(db, user, [row])[0]


@router.get("/applications/{application_id}")
def application(application_id: int, db: DB, user: CurrentUser):
    return snapshot(db, user, [owned(db, user, Application, application_id)])[0]


@router.patch("/applications/{application_id}")
def edit_application(application_id: int, body: ApplicationChanges, db: DB, user: CurrentUser):
    row = owned(db, user, Application, application_id)
    changes = body.model_dump(exclude_unset=True, exclude={"confirm_deadline"})
    if body.confirm_deadline and not body.deadline:
        raise HTTPException(422, "请填写核对后的截止日期")
    if "deadline" in changes:
        if (
            body.deadline is None
            and row.deadline_origin == "catalog"
            and DeadlineReview(user).application(row)["needs_review"]
        ):
            # A form may send back the masked value with an unrelated status edit.
            changes.pop("deadline")
        elif body.confirm_deadline or body.deadline != row.deadline:
            row.deadline_origin = "manual"
    for key, value in changes.items():
        setattr(row, key, value)
    db.commit()
    return snapshot(db, user, [row])[0]


@router.delete("/applications/{application_id}")
def remove_application(application_id: int, db: DB, user: CurrentUser):
    db.delete(owned(db, user, Application, application_id))
    db.commit()
    return {"ok": True}


@router.get("/tasks")
def tasks(db: DB, user: CurrentUser):
    rows = db.scalars(select(Task).where(Task.user_id == user.id).order_by(Task.id))
    review = DeadlineReview(user)
    return [task_json(t, review) for t in rows]


@router.post("/tasks")
def create_task(body: NewTask, db: DB, user: CurrentUser):
    if body.application_id:
        owned(db, user, Application, body.application_id).updated_at = now()
    row = Task(user_id=user.id, **body.model_dump())
    db.add(row)
    db.commit()
    return task_json(row)


@router.patch("/tasks/{task_id}")
def edit_task(task_id: int, body: TaskChanges, db: DB, user: CurrentUser):
    row = owned(db, user, Task, task_id)
    review = DeadlineReview(user)
    changes = body.model_dump(exclude_unset=True, exclude={"confirm_deadline"})
    if body.confirm_deadline and not body.due_date:
        raise HTTPException(422, "请填写核对后的截止日期")
    source = FAVORITE_KEY.fullmatch(row.source_key or "")
    if source and ("due_date" in changes or "due_time" in changes):
        if review.task(row):
            if body.due_date is None:
                if body.due_time is not None:
                    raise HTTPException(422, "请同时填写核对后的截止日期")
                changes.pop("due_date", None)
            # A client can echo the hidden time with an otherwise unchanged date.
            if (
                body.due_time is None
                and body.due_date in (None, row.due_date)
                and not body.confirm_deadline
            ):
                changes.pop("due_time", None)
        if body.confirm_deadline or any(
            name in changes and changes[name] != getattr(row, name)
            for name in ("due_date", "due_time")
        ):
            row.source_key = row.source_key.partition("@")[0] + "@manual"
    for app_id in {body.application_id, row.application_id} - {None}:
        owned(db, user, Application, app_id).updated_at = now()
    for key, value in changes.items():
        setattr(row, key, value)
    db.commit()
    return task_json(row, review)


@router.delete("/tasks/{task_id}")
def remove_task(task_id: int, db: DB, user: CurrentUser):
    task = owned(db, user, Task, task_id)
    if task.application_id:
        owned(db, user, Application, task.application_id).updated_at = now()
    db.delete(task)
    db.commit()
    return {"ok": True}


@router.get("/documents")
def documents(db: DB, user: CurrentUser):
    rows = db.scalars(
        select(Document).where(Document.user_id == user.id).order_by(Document.id.desc())
    )
    return [doc_json(d) for d in rows]


class MaterialCategory(Input):
    type: str = Field(min_length=1, max_length=100)


@router.patch("/documents/{document_id}")
def categorize(document_id: int, body: MaterialCategory, db: DB, user: CurrentUser):
    row = owned(db, user, Document, document_id)
    # Reclassify the version family, without changing hashes or application bindings.
    for version in db.scalars(
        select(Document).where(Document.user_id == user.id, Document.group_id == row.group_id)
    ):
        version.type = body.type
    db.commit()
    return doc_json(row)


@router.get("/documents/{document_id}/original")
def original(document_id: int, request: Request, db: DB, user: CurrentUser):
    # Standalone imports are keyed just like the browser vault. No paths from requests.
    missing = HTTPException(404, "此设备上没有对应原件")
    if not getattr(request.app.state, "standalone", False):
        raise missing
    doc = owned(db, user, Document, document_id)
    if not re.fullmatch("[a-f0-9]{64}", doc.sha256 or "") or not 0 < (doc.size or 0) <= 52428800:
        raise missing
    folder = Path.cwd() / "Originals"
    key = hashlib.sha256(f"{user.id}|{user.email}|{doc.sha256}".encode()).hexdigest()
    path = folder / key
    try:
        if (
            folder.is_symlink()
            or path.is_symlink()
            or not path.is_file()
            or path.stat().st_size != doc.size
        ):
            raise missing
        data = path.read_bytes()
    except OSError:
        raise missing from None
    if hashlib.sha256(data).hexdigest() != doc.sha256:
        raise missing
    return Response(
        data,
        media_type="application/octet-stream",
        headers={"Cache-Control": "no-store", "Content-Disposition": "attachment"},
    )


@router.post("/documents")
def create_document(body: NewDocument, db: DB, user: CurrentUser):
    row = Document(user_id=user.id, **body.model_dump(exclude={"document_id"}))
    if body.document_id:
        old = owned(db, user, Document, body.document_id)
        if old.type != row.type:
            raise HTTPException(422, "同一材料的新版本需要保持材料类型一致")
        row.group_id = old.group_id
        row.version = (
            db.scalar(
                select(func.max(Document.version)).where(
                    Document.user_id == user.id, Document.group_id == row.group_id
                )
            )
            + 1
        )
    db.add(row)
    db.commit()
    return doc_json(row)


@router.put("/applications/{application_id}/documents/{document_id}")
def bind(application_id: int, document_id: int, db: DB, user: CurrentUser):
    app = owned(db, user, Application, application_id)
    doc = owned(db, user, Document, document_id)
    binding = db.scalar(
        select(Binding).where(Binding.application_id == app.id, Binding.group_id == doc.group_id)
    )
    if binding:
        binding.document_id = doc.id
    else:
        db.add(Binding(application_id=app.id, document_id=doc.id, group_id=doc.group_id))
    app.updated_at = now()
    db.commit()
    return snapshot(db, user, [app])[0]


@router.delete("/applications/{application_id}/documents/{document_id}")
def unbind(application_id: int, document_id: int, db: DB, user: CurrentUser):
    app = owned(db, user, Application, application_id)
    doc = owned(db, user, Document, document_id)
    binding = db.get(Binding, (app.id, doc.id))
    if binding:
        db.delete(binding)
        app.updated_at = now()
        db.commit()
    return snapshot(db, user, [app])[0]
