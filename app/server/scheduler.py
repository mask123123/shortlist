"""Execute only the two explicitly enabled local workflows. No external provider or shell actions."""

import argparse
import asyncio
from datetime import datetime, time
import logging
import os
import time as clock
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from sqlalchemy import select
from sqlalchemy.orm import Session

from accounts import CurrentUser
import inbox
from storage import (
    DB,
    AutomationRun,
    DailySchedule,
    Login,
    ScheduleEvent,
    User,
    database_engine,
    database_url,
    now,
)

router = APIRouter(prefix="/automations/schedules", tags=["schedules"])
Action = Literal["briefing", "favorite_deadlines"]
DEFAULTS = {"briefing": "09:00", "favorite_deadlines": "10:00"}
LOG = logging.getLogger("shortlist.scheduler")
POLL_SECONDS = 30


def local_now():
    return datetime.now(inbox.LOCAL)


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    time: str = Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    enabled: StrictBool


def pending(at):
    done = (
        select(ScheduleEvent.id)
        .where(ScheduleEvent.schedule_id == DailySchedule.id, ScheduleEvent.local_day == at.date())
        .exists()
    )
    return (DailySchedule.enabled.is_(True), DailySchedule.at_time <= at.time(), ~done)


def lock_writes(db):
    connection = db.connection()
    if (
        connection.dialect.name == "sqlite"
        and not connection.connection.driver_connection.in_transaction
    ):
        connection.exec_driver_sql("BEGIN IMMEDIATE")


def execute_one(engine, schedule_id, at):
    with Session(engine) as db, db.begin():
        lock_writes(db)
        # PostgreSQL contenders skip in-flight rows. Recheck the day inside the same transaction.
        row = db.scalar(
            select(DailySchedule)
            .where(
                DailySchedule.id == schedule_id,
                DailySchedule.enabled.is_(True),
                DailySchedule.at_time <= at.time(),
            )
            .with_for_update(skip_locked=True)
        )
        if not row:
            return "skipped"
        # A previous worker may have committed after the first SELECT took its snapshot.
        if (
            db.scalar(
                select(ScheduleEvent.id).where(
                    ScheduleEvent.schedule_id == row.id, ScheduleEvent.local_day == at.date()
                )
            )
            is not None
        ):
            return "skipped"
        event = ScheduleEvent(schedule_id=row.id, local_day=at.date(), status="pending")
        db.add(event)
        db.flush()
        try:
            # Roll back task changes on failure while keeping the dated failure receipt.
            with db.begin_nested():
                user = db.get(User, row.user_id)
                operation = {"briefing": inbox.briefing, "favorite_deadlines": inbox.favorite_deadlines}[
                    row.action
                ]
                summary, items, count = operation(db, user)
                result = AutomationRun(
                    user_id=row.user_id,
                    action=row.action,
                    summary=summary,
                    items=items,
                    created_count=count,
                )
                db.add(result)
                db.flush()
                event.run_id = result.id
                event.summary = summary
                event.status = "success"
        except Exception:
            event.run_id = None
            event.status = "failed"
            event.summary = "本次运行失败，未保存任务变更。请核对申请数据后手动重试。"
        return event.status


def run_due(engine, *, user_id=None, schedule_id=None):
    current = local_now()
    query = select(DailySchedule.id).where(*pending(current))
    if user_id is not None:
        query = query.where(DailySchedule.user_id == user_id)
    if schedule_id is not None:
        query = query.where(DailySchedule.id == schedule_id)
    with Session(engine) as db:
        ids = list(db.scalars(query.order_by(DailySchedule.id)))
    counts = {"success": 0, "failed": 0, "skipped": 0}
    for key in ids:
        at = local_now()
        if at.date() != current.date():
            break
        try:
            counts[execute_one(engine, key, at)] += 1
        except Exception:
            # A transaction-level database fault has no receipt. The next poll may retry.
            counts["failed"] += 1
            LOG.warning("Schedule transaction unavailable. Will retry uncommitted work.")
    return counts


def resume_for_session(engine, token_hash):
    try:
        with Session(engine) as db:
            uid = db.scalar(
                select(Login.user_id).where(Login.token_hash == token_hash, Login.expires_at > now())
            )
        if uid:
            run_due(engine, user_id=uid)
    except Exception:
        LOG.warning("Could not refresh local schedules.")


def safe_sweep(engine):
    try:
        return run_due(engine)
    except Exception:
        LOG.warning("Schedule storage unavailable. Check database migrations.")
        return {"success": 0, "failed": 1, "skipped": 0}


async def local_loop(engine):
    """Single-process, file-backed SQLite app. Offload the short read and any due work."""
    while True:
        await asyncio.sleep(POLL_SECONDS)
        await asyncio.to_thread(safe_sweep, engine)


def as_list(db, uid):
    rows = {
        row.action: row for row in db.scalars(select(DailySchedule).where(DailySchedule.user_id == uid))
    }
    out = []
    for key, default in DEFAULTS.items():
        row = rows.get(key)
        history = []
        if row:
            events = db.scalars(
                select(ScheduleEvent)
                .where(ScheduleEvent.schedule_id == row.id)
                .order_by(ScheduleEvent.local_day.desc())
                .limit(10)
            )
            history = [
                dict(
                    id=e.id,
                    local_day=e.local_day,
                    status=e.status,
                    created_at=e.created_at.isoformat() + "Z",
                    summary=e.summary,
                    run_id=e.run_id,
                )
                for e in events
            ]
        out.append(
            dict(
                action=key,
                time=row.at_time.strftime("%H:%M") if row else default,
                enabled=bool(row and row.enabled),
                history=history,
            )
        )
    return out


@router.get("")
def schedules(db: DB, user: CurrentUser):
    return as_list(db, user.id)


@router.put("/{action}")
def save_schedule(action: Action, body: Change, db: DB, user: CurrentUser):
    lock_writes(db)
    row = db.scalar(
        select(DailySchedule)
        .where(DailySchedule.user_id == user.id, DailySchedule.action == action)
        .with_for_update()
    )
    if not row:
        row = DailySchedule(user_id=user.id, action=action)
        db.add(row)
    row.enabled = body.enabled
    row.at_time = time.fromisoformat(body.time)
    db.commit()
    if body.enabled:
        run_due(db.get_bind(), user_id=user.id, schedule_id=row.id)
    return as_list(db, user.id)


def main():
    parser = argparse.ArgumentParser(description="按香港时间执行已开启的每日简报和收藏提醒。")
    parser.add_argument("--once", action="store_true", help="只检查一次到期计划。")
    args = parser.parse_args()
    url = database_url()
    if os.getenv("RAILWAY_ENVIRONMENT_ID") and not url.startswith("postgresql+psycopg://"):
        raise SystemExit("Set DATABASE_URL to the API's PostgreSQL database before starting the worker.")
    engine = database_engine(url)
    try:
        while True:
            result = safe_sweep(engine)
            if args.once or result["success"] or result["failed"]:
                print(
                    f"completed={result['success']} failed={result['failed']} skipped={result['skipped']}",
                    flush=True,
                )
            if args.once:
                return int(bool(result["failed"]))
            clock.sleep(POLL_SECONDS)
    finally:
        engine.dispose()


if __name__ == "__main__":
    raise SystemExit(main())
