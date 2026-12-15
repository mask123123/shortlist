"""Persistence shared by the API and Alembic."""

import os
from datetime import date, datetime, time, timezone
from decimal import Decimal
from pathlib import Path
from typing import Annotated
from uuid import uuid4

from fastapi import Depends, Request
from sqlalchemy import (
    JSON,
    BigInteger,
    ForeignKey,
    Index,
    Numeric,
    String,
    UniqueConstraint,
    create_engine,
    event,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column
from sqlalchemy.pool import StaticPool


def now():
    return datetime.now(timezone.utc).replace(tzinfo=None)  # database timestamps are UTC


def database_url():
    default = f"sqlite:///{Path(__file__).resolve().parent / 'app.db'}"
    url = os.environ.get("DATABASE_URL") or default
    if url.startswith(("postgres://", "postgresql://")):
        url = "postgresql+psycopg://" + url.split("://", 1)[1]
    return url


def database_engine(url):
    if not url.startswith("sqlite"):
        # Reuse the HTTP execution slots without discarding overflow connections after each burst.
        return create_engine(
            url, pool_size=12, max_overflow=3, pool_pre_ping=True, hide_parameters=True
        )
    options = {"poolclass": StaticPool} if url.endswith((":memory:", "://")) else {}
    engine = create_engine(
        url,
        connect_args={"check_same_thread": False, "timeout": 10},
        hide_parameters=True,
        **options,
    )

    @event.listens_for(engine, "connect")
    def enforce_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys = ON")

    return engine


def open_session(request: Request):
    with Session(request.app.state.engine, expire_on_commit=False) as db:
        yield db


DB = Annotated[Session, Depends(open_session)]


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(320), unique=True)
    name: Mapped[str] = mapped_column(String(150))
    password_hash: Mapped[str]
    profile: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(default=now)


class Owned:
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)


class Login(Owned, Base):
    __tablename__ = "logins"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    expires_at: Mapped[datetime] = mapped_column(index=True)


class Favorite(Owned, Base):
    __tablename__ = "favorites"
    __table_args__ = (UniqueConstraint("user_id", "slug"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    slug: Mapped[str] = mapped_column(String(255))


class Application(Owned, Base):
    __tablename__ = "applications"
    __table_args__ = (UniqueConstraint("user_id", "slug"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    slug: Mapped[str] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(String(32), default="draft")
    submission_status: Mapped[str] = mapped_column(
        String(32), default="draft", server_default="draft"
    )
    materials_status: Mapped[str] = mapped_column(
        String(32), default="pending", server_default="pending"
    )
    payment_status: Mapped[str] = mapped_column(
        String(32), default="pending", server_default="pending"
    )
    interview_status: Mapped[str] = mapped_column(String(32), default="none", server_default="none")
    decision_status: Mapped[str] = mapped_column(
        String(32), default="pending", server_default="pending"
    )
    application_number: Mapped[str] = mapped_column(String(128), default="", server_default="")
    deadline: Mapped[date | None]
    school_name: Mapped[str | None] = mapped_column(String(160))
    program_name: Mapped[str | None] = mapped_column(String(240))
    deadline_origin: Mapped[str | None] = mapped_column(String(16))
    notes: Mapped[str] = mapped_column(default="")
    created_at: Mapped[datetime] = mapped_column(default=now)
    updated_at: Mapped[datetime] = mapped_column(default=now, onupdate=now)


class Task(Owned, Base):
    __tablename__ = "tasks"
    __table_args__ = (Index("uq_task_source", "user_id", "source_key", unique=True),)
    source_key: Mapped[str | None] = mapped_column(String(320))
    id: Mapped[int] = mapped_column(primary_key=True)
    application_id: Mapped[int | None] = mapped_column(
        ForeignKey("applications.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String(500))
    due_date: Mapped[date | None]
    due_time: Mapped[time | None]
    kind: Mapped[str] = mapped_column(String(80), default="task", server_default="task")
    notes: Mapped[str] = mapped_column(default="", server_default="")
    done: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=now)


class Document(Owned, Base):
    __tablename__ = "documents"
    __table_args__ = (UniqueConstraint("user_id", "group_id", "version"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    group_id: Mapped[str] = mapped_column(String(32), default=lambda: uuid4().hex)
    name: Mapped[str] = mapped_column(String(255))
    type: Mapped[str] = mapped_column(String(100))
    filename: Mapped[str] = mapped_column(String(255), default="")
    notes: Mapped[str] = mapped_column(default="")
    sha256: Mapped[str | None] = mapped_column(String(64))
    size: Mapped[int | None] = mapped_column(BigInteger)
    version: Mapped[int] = mapped_column(default=1)
    created_at: Mapped[datetime] = mapped_column(default=now)


class Binding(Base):
    __tablename__ = "application_documents"
    application_id: Mapped[int] = mapped_column(
        ForeignKey("applications.id", ondelete="CASCADE"), primary_key=True
    )
    document_id: Mapped[int] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), primary_key=True
    )
    group_id: Mapped[str] = mapped_column(String(32))
    __table_args__ = (UniqueConstraint("application_id", "group_id"),)


class Record(Owned):
    id: Mapped[int] = mapped_column(primary_key=True)
    created_at: Mapped[datetime] = mapped_column(default=now)
    updated_at: Mapped[datetime] = mapped_column(default=now, onupdate=now)


class Recommender(Record, Base):
    __tablename__ = "recommenders"
    application_id: Mapped[int] = mapped_column(
        ForeignKey("applications.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(255))
    email: Mapped[str] = mapped_column(String(320), default="")
    status: Mapped[str] = mapped_column(String(32), default="planned")
    deadline: Mapped[date | None]
    notes: Mapped[str] = mapped_column(default="")


class Offer(Record, Base):
    __tablename__ = "offers"
    application_id: Mapped[int] = mapped_column(
        ForeignKey("applications.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(32), default="conditional")
    status: Mapped[str] = mapped_column(String(32), default="pending")
    deadline: Mapped[date | None]
    deposit: Mapped[Decimal | None] = mapped_column(Numeric(16, 2))
    currency: Mapped[str] = mapped_column(String(10), default="")
    conditions: Mapped[str] = mapped_column(default="")
    notes: Mapped[str] = mapped_column(default="")


class Note(Record):
    # Keep writing and personal notes even when their linked application is removed.
    application_id: Mapped[int | None] = mapped_column(
        ForeignKey("applications.id", ondelete="SET NULL"), index=True
    )
    title: Mapped[str] = mapped_column(String(500))
    content: Mapped[str] = mapped_column(default="")


class Essay(Note, Base):
    __tablename__ = "essays"
    __table_args__ = (Index("uq_personal_original", "user_id", "source_document_id", unique=True),)
    source_document_id: Mapped[int | None] = mapped_column(ForeignKey("documents.id"))
    type: Mapped[str] = mapped_column(String(80), default="PS")
    version: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": version}


class EssayRevision(Base):
    __tablename__ = "essay_revisions"
    __table_args__ = (UniqueConstraint("essay_id", "version"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    essay_id: Mapped[int] = mapped_column(ForeignKey("essays.id", ondelete="CASCADE"), index=True)
    version: Mapped[int]
    title: Mapped[str] = mapped_column(String(500))
    content: Mapped[str]
    type: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(default=now)


class Memory(Note, Base):
    __tablename__ = "memories"
    category: Mapped[str] = mapped_column(String(80), default="general")


class InboxMessage(Owned, Base):
    __tablename__ = "inbox_messages"
    __table_args__ = (UniqueConstraint("user_id", "fingerprint"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    fingerprint: Mapped[str] = mapped_column(String(64))
    subject: Mapped[str] = mapped_column(String(512))
    sender: Mapped[str] = mapped_column(String(512))
    received_at: Mapped[datetime | None]
    summary: Mapped[str] = mapped_column(String(500))
    category: Mapped[str] = mapped_column(String(32))
    application_id: Mapped[int | None] = mapped_column(
        ForeignKey("applications.id", ondelete="SET NULL")
    )
    task_id: Mapped[int | None] = mapped_column(ForeignKey("tasks.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String(32), default="new")
    task_title: Mapped[str] = mapped_column(String(500))
    due_date: Mapped[date | None]


class AutomationRun(Owned, Base):
    __tablename__ = "automation_runs"
    id: Mapped[int] = mapped_column(primary_key=True)
    action: Mapped[str] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(default=now)
    summary: Mapped[str]
    items: Mapped[list] = mapped_column(JSON)
    created_count: Mapped[int] = mapped_column(default=0)


class CoachingSettings(Base):
    __tablename__ = "coaching_settings"
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    provider: Mapped[str] = mapped_column(String(32), default="rules")
    model_enabled: Mapped[bool] = mapped_column(default=False)


class SkillInstall(Owned, Base):
    __tablename__ = "skill_installs"
    __table_args__ = (UniqueConstraint("user_id", "skill_id", "assistant"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    skill_id: Mapped[str] = mapped_column(String(40))
    assistant: Mapped[str] = mapped_column(String(40))
    enabled: Mapped[bool] = mapped_column(default=True)


class DemoEntry(Owned, Base):
    __tablename__ = "demo_skill_ledger"
    __table_args__ = (UniqueConstraint("user_id", "skill_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    skill_id: Mapped[str] = mapped_column(String(40))
    amount: Mapped[int]
    balance: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(default=now)


class CoachLog(Owned, Base):
    __tablename__ = "coaching_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    skill_id: Mapped[str] = mapped_column(String(40))
    assistant: Mapped[str] = mapped_column(String(40))
    provider: Mapped[str] = mapped_column(String(32))
    trial: Mapped[bool]
    status: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(default=now)


class IntegrationGrant(Owned, Base):
    __tablename__ = "integration_grants"
    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    favorite_write: Mapped[bool] = mapped_column(default=False)
    task_write: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=now)
    expires_at: Mapped[datetime]
    revoked_at: Mapped[datetime | None]


class IntegrationAudit(Base):
    __tablename__ = "integration_audit"
    id: Mapped[int] = mapped_column(primary_key=True)
    grant_id: Mapped[int] = mapped_column(
        ForeignKey("integration_grants.id", ondelete="CASCADE"), index=True
    )
    action: Mapped[str] = mapped_column(String(32))
    result: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column(default=now)


class DailySchedule(Owned, Base):
    __tablename__ = "daily_schedules"
    __table_args__ = (
        UniqueConstraint("user_id", "action"),
        Index("ix_daily_schedules_due", "enabled", "at_time"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    action: Mapped[str] = mapped_column(String(40))
    at_time: Mapped[time]
    enabled: Mapped[bool] = mapped_column(default=False)
    updated_at: Mapped[datetime] = mapped_column(default=now, onupdate=now)


class ScheduleEvent(Base):
    __tablename__ = "schedule_events"
    __table_args__ = (UniqueConstraint("schedule_id", "local_day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    schedule_id: Mapped[int] = mapped_column(ForeignKey("daily_schedules.id", ondelete="CASCADE"))
    local_day: Mapped[date]
    status: Mapped[str] = mapped_column(String(16))
    summary: Mapped[str] = mapped_column(default="")
    run_id: Mapped[int | None] = mapped_column(
        ForeignKey("automation_runs.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(default=now)


class ProgressSignal(Owned, Base):
    __tablename__ = "progress_signals"
    __table_args__ = (
        UniqueConstraint("user_id", "slug", "intake", "kind", "url", name="uq_progress_signal"),
        Index("ix_progress_aggregate", "intake", "share", "slug", "month", "kind"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    slug: Mapped[str] = mapped_column(String(128))
    intake: Mapped[int]
    month: Mapped[str] = mapped_column(String(7))
    kind: Mapped[str] = mapped_column(String(20))
    source: Mapped[str] = mapped_column(String(16))
    url: Mapped[str] = mapped_column(String(500))
    share: Mapped[bool]
