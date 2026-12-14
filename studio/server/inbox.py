"""Opt-in .eml parsing and manually invoked application workflows. No network clients."""

import hashlib
import re
from datetime import date, datetime, time, timedelta, timezone
from email import policy
from email.parser import BytesParser
from email.utils import parseaddr, parsedate_to_datetime
from typing import Literal

from bs4 import BeautifulSoup
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field
from sqlalchemy import func, select

from accounts import CurrentUser
from catalog.matching import applicable_cycle
import catalog
from catalog import get_program
from records import calendar_entries
from storage import Application, AutomationRun, DB, Favorite, InboxMessage, Task
from workspace import FAVORITE_KEY, Input, deadline_reason, owned, task_json

router = APIRouter()
MAX_MAIL = 5 * 1024 * 1024
LOCAL = timezone(timedelta(hours=8))
MONTHS = {
    name[:3]: idx
    for idx, name in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split(), 1)
}
MONTH = r"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?"
DATE_PATTERN = re.compile(
    rf"(20\d{{2}})[年./-](\d{{1,2}})[月./-](\d{{1,2}})日?|"
    rf"(\d{{1,2}})(?:st|nd|rd|th)?\s+({MONTH}),?\s+(20\d{{2}})|"
    rf"({MONTH})\s+(\d{{1,2}})(?:st|nd|rd|th)?,?\s+(20\d{{2}})",
    re.I,
)
DEADLINE_HINT = re.compile(
    r"(?:截止|最迟|不晚于|之前|前提交|\b(?:by|before|due|deadline|no later than)\b)", re.I
)

# A draft is always subject to user review. Never apply a category to an application.
CATEGORIES = [
    (
        "rejection",
        r"application (?:has been |is |was )?(?:unsuccessful|rejected|declined)|not (?:been )?selected for admission|not able to offer|unable to offer|not (?:been )?admitted|未获录取|未被录取|申请未成功",
        "核对申请结果",
    ),
    ("interview", r"interview|面试|面談|面試", "确认面试安排"),
    (
        "recommendation",
        r"recommendation letter|letter of recommendation|reference letter|referee|recommender|推荐信|推薦信",
        "跟进推荐信",
    ),
    (
        "materials",
        r"missing (?:documents?|materials?)|additional documents?|outstanding documents?|incomplete application|supplementary (?:materials?|documents?)|补交|补件|补充材料|補交",
        "核对补件要求",
    ),
    (
        "offer",
        r"offer of admission|admission offer|conditional offer|pleased to offer|you have been admitted|accept your offer|录取通知|錄取通知|获得录取",
        "核对录取条件与回复期限",
    ),
    (
        "receipt",
        r"application (?:has been )?(?:received|submitted)|received your application|acknowledg(?:e)?ment of application|payment receipt|已收到.*申请|申请回执",
        "核对申请回执",
    ),
]


def draft_deadline(text):
    """Avoid interpreting receipt dates, relative dates or ambiguous numeric conventions."""
    found = set()
    for match in DATE_PATTERN.finditer(text):
        if not DEADLINE_HINT.search(text[max(match.start() - 50, 0) : match.start()]) and not re.match(
            r"\s*(?:之前|前提交|截止)", text[match.end() : match.end() + 10]
        ):
            continue
        y, m, d, d1, m1, y1, m2, d2, y2 = match.groups()
        try:
            found.add(
                date(
                    int(y or y1 or y2),
                    int(m) if m else MONTHS[(m1 or m2)[:3].lower()],
                    int(d or d1 or d2),
                )
            )
        except ValueError:
            continue
    return next(iter(found)) if len(found) == 1 else None


def clean(value):
    return " ".join(str(value).replace("\x00", "").split())


def parse_mail(raw, *, reject_sensitive=None):
    if not raw or len(raw) > MAX_MAIL:
        raise ValueError("empty or oversized message")
    # Bound parser work. Never open archives, load remote images or retain attachments.
    if (
        raw.count(b"\n--") > 500
        or raw.count(b"\n") > 120000
        or not re.search(rb"\r?\n\r?\n", raw[:65536])
    ):
        raise ValueError("message is too complex")
    mail = BytesParser(policy=policy.default).parsebytes(raw)
    sender = clean(mail.get("from", ""))[:512]
    subject = clean(mail.get("subject", ""))[:512]
    if not subject or "@" not in parseaddr(sender)[1]:
        raise ValueError("missing sender or subject")
    received = None
    if mail.get("date"):
        try:
            value = parsedate_to_datetime(str(mail["date"]))
            if value.tzinfo is not None:
                received = value.astimezone(timezone.utc).replace(tzinfo=None)
        except (ValueError, OverflowError, TypeError):
            pass
    body = ""
    part = mail.get_body(preferencelist=("plain", "html"))
    if part and not part.is_attachment():
        data = part.get_payload(decode=True) or b""
        try:
            body = data[:262144].decode(part.get_content_charset() or "utf-8", errors="replace")
        except (LookupError, ValueError):
            body = data[:262144].decode("utf-8", errors="replace")
        if part.get_content_type() == "text/html":
            parsed = BeautifulSoup(body, "html.parser")
            for tag in parsed(["script", "style", "head", "template"]):
                tag.decompose()
            body = parsed.get_text(separator=" ")
    body = clean(body)
    if reject_sensitive and reject_sensitive(subject + "\n" + body):
        raise ValueError("sensitive message")
    text = (subject + " " + body)[:12000]
    category, action = "other", "查看邮件"
    for label, keywords, title in CATEGORIES:
        if re.search(keywords, text, re.I):
            category, action = label, title
            break
    message_id = clean(mail.get("message-id", ""))
    identity = (
        f"{sender}\n{message_id}" if message_id else "\n".join([sender, subject, str(received), body])
    )
    return dict(
        fingerprint=hashlib.sha256(identity.encode()).hexdigest(),
        subject=subject,
        sender=sender,
        received_at=received,
        summary=body[:500],
        category=category,
        task_title=f"{action} · {subject}"[:500],
        due_date=draft_deadline(text),
    )


def guess_application(db, user, parsed):
    """Prefer an explicit application number. Leave ambiguous matches unassigned."""
    domain = parseaddr(parsed["sender"])[1].split("@")[-1].casefold()
    text = (parsed["subject"] + " " + parsed["summary"]).casefold()
    candidates = []
    for app in db.scalars(select(Application).where(Application.user_id == user.id)):
        number = app.application_number.casefold()
        if len(number) >= 5 and re.search(rf"(?<!\w){re.escape(number)}(?!\w)", text):
            candidates.append((10000, app.id))
            continue
        program = get_program(app.slug)
        if not program:
            continue
        abbr = app.slug.split("-")[0].casefold()
        school_domain = (
            "hku.hk"
            if abbr == "hku"
            else f"{abbr}.edu." + ("sg" if program["country"] == "Singapore" else "hk")
        )
        school = (
            domain == school_domain
            or domain.endswith("." + school_domain)
            or re.search(rf"\b{re.escape(abbr)}\b", text)
            or program["school"].casefold() in text
        )
        if school:
            name = program["name"].casefold()
            candidates.append((len(name) + 1 if name in text else 1, app.id))
    candidates.sort(reverse=True)
    if candidates and (len(candidates) == 1 or candidates[0][0] > candidates[1][0]):
        return candidates[0][1]
    return None


class EditMail(Input):
    status: Literal["new", "reviewed", "archived"] = "new"
    task_title: str = Field("", min_length=1, max_length=500)
    application_id: int | None = Field(None, gt=0)
    due_date: date | None = None


def message_json(row, duplicate=False):
    return dict(
        id=row.id,
        subject=row.subject,
        sender=row.sender,
        summary=row.summary,
        category=row.category,
        received_at=row.received_at.isoformat() + "Z" if row.received_at else None,
        application_id=row.application_id,
        status=row.status,
        task_title=row.task_title,
        due_date=row.due_date,
        task_id=row.task_id,
        duplicate=duplicate,
    )


async def eml_body(request: Request):
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() not in {
        "message/rfc822",
        "application/octet-stream",
    }:
        raise HTTPException(415, "请选择 .eml 邮件原件")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_MAIL:
            raise HTTPException(413, "邮件不得超过 5 MB")
        data.extend(chunk)
    return bytes(data)


@router.post(
    "/inbox/import",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"message/rfc822": {"schema": {"type": "string", "format": "binary"}}},
        }
    },
)
def import_message(db: DB, user: CurrentUser, raw: bytes = Depends(eml_body)):
    try:
        parsed = parse_mail(raw)
    except Exception:
        # Malformed MIME and invalid charset headers must never be echoed or logged.
        raise HTTPException(422, "无法解析邮件，请选择含发件人和主题的 .eml 文件") from None
    return save_parsed(db, user, parsed)


def save_parsed(db, user, parsed):
    row = db.scalar(
        select(InboxMessage).where(
            InboxMessage.user_id == user.id, InboxMessage.fingerprint == parsed["fingerprint"]
        )
    )
    if row:
        return message_json(row, True)
    row = InboxMessage(user_id=user.id, application_id=guess_application(db, user, parsed), **parsed)
    db.add(row)
    db.commit()
    return message_json(row)


@router.get("/inbox")
def inbox(db: DB, user: CurrentUser):
    query = (
        select(InboxMessage)
        .where(InboxMessage.user_id == user.id)
        .order_by(InboxMessage.received_at.desc().nulls_last(), InboxMessage.id.desc())
    )
    return [message_json(row) for row in db.scalars(query)]


@router.patch("/inbox/{item_id}")
def edit_message(item_id: int, body: EditMail, db: DB, user: CurrentUser):
    row = owned(db, user, InboxMessage, item_id)
    if body.application_id:
        owned(db, user, Application, body.application_id)
    for key, value in body.model_dump(exclude_unset=True).items():
        setattr(row, key, value)
    db.commit()
    return message_json(row)


@router.delete("/inbox/{item_id}")
def remove_message(item_id: int, db: DB, user: CurrentUser):
    db.delete(owned(db, user, InboxMessage, item_id))
    db.commit()
    return {"ok": True}


@router.post("/inbox/{item_id}/task")
def confirm_task(item_id: int, db: DB, user: CurrentUser):
    row = owned(db, user, InboxMessage, item_id)
    key = "email:" + row.fingerprint
    task = db.scalar(select(Task).where(Task.user_id == user.id, Task.source_key == key))
    if not task:
        task = Task(
            user_id=user.id,
            application_id=row.application_id,
            title=row.task_title,
            kind="email",
            due_date=row.due_date,
            source_key=key,
        )
        db.add(task)
        db.flush()
    row.task_id = task.id
    row.status = "reviewed"
    db.commit()
    return task_json(task)


class Run(Input):
    action: Literal["briefing", "favorite_deadlines"]


def list_programs():
    # Never mutate this shared, minute/report-version keyed catalog. Avoid copying evidence
    # and course descriptions for every user with unfinished reminders.
    return list(catalog._current().values())


def briefing(db, user):
    today = datetime.now(LOCAL).date()
    reviews = []
    events = calendar_entries(db, user, end=today + timedelta(days=6), reviews=reviews)
    entries = [event for event in events if not event["done"] and not event.get("needs_review")]
    new = db.scalar(
        select(func.count())
        .select_from(InboxMessage)
        .where(InboxMessage.user_id == user.id, InboxMessage.status == "new")
    )
    overdue = sum(event["date"] < today for event in entries)
    upcoming = len(entries) - overdue
    items = [f"{e['date']} {e['time'] or ''}".strip() + " · " + e["title"] for e in entries[:50]]
    summary = f"{today} · 逾期 {overdue} 项，未来 7 天内 {upcoming} 项，未核对邮件 {new} 封"
    if reviews:
        # Reserve space without confusing historical dates with current deadlines.
        summary += f"，待复核提醒 {len(reviews)} 项"
        items = items[: 50 - min(len(reviews), 10)] + reviews[:10]
    return summary, items, 0


def favorite_deadlines(db, user):
    favorites = set(db.scalars(select(Favorite.slug).where(Favorite.user_id == user.id)))
    apps = {a.slug: a for a in db.scalars(select(Application).where(Application.user_id == user.id))}
    keys = set()
    reminders = select(Task.source_key, Task.due_date).where(
        Task.user_id == user.id, Task.source_key.like("favorite:%")
    )
    for source, due in db.execute(reminders):
        key = FAVORITE_KEY.fullmatch(source)
        if key:
            keys.add(source.partition("@")[0])
            if due:
                # A user may already have moved this reminder to the next round.
                keys.add(f"favorite:{key[1]}:{due.isoformat()}")
    items = []
    skipped = 0
    for program in list_programs():
        slug = program["slug"]
        if slug not in favorites:
            continue
        deadline = program.get("next_deadline")
        app = apps.get(slug)
        key = f"favorite:{slug}:{deadline}"
        if (
            not deadline
            or not applicable_cycle(program, user.profile)
            or key in keys
            or deadline_reason(program, user.profile, deadline)
            or (
                app
                and (
                    app.submission_status != "draft"
                    or app.status not in {"draft", "preparing"}
                    or app.decision_status != "pending"
                )
            )
        ):
            skipped += 1
            continue
        title = f"核对申请截止日 · {program['school']} · {program['name']}"[:500]
        clock = next((d.get("time") for d in program["deadlines"] if d["date"] == deadline), None)
        task = Task(
            user_id=user.id,
            title=title,
            source_key=key + "@" + (clock or "-"),
            kind="deadline",
            due_date=date.fromisoformat(deadline),
            due_time=time.fromisoformat(clock) if clock else None,
            application_id=app.id if app else None,
            notes=program["url"],
        )
        db.add(task)
        items.append(f"{deadline} · {program['name']}")
    return f"已生成 {len(items)} 条截止日任务，跳过 {skipped} 个项目", items, len(items)


def run_json(row):
    return dict(
        id=row.id,
        created_at=row.created_at.isoformat() + "Z",
        action=row.action,
        summary=row.summary,
        items=row.items,
        created_count=row.created_count,
    )


@router.post("/automations/run")
def run(body: Run, db: DB, user: CurrentUser):
    action = {"briefing": briefing, "favorite_deadlines": favorite_deadlines}[body.action]
    summary, items, count = action(db, user)
    row = AutomationRun(
        user_id=user.id, action=body.action, summary=summary, items=items, created_count=count
    )
    db.add(row)
    db.commit()
    return run_json(row)


@router.get("/automations/runs")
def history(db: DB, user: CurrentUser):
    query = (
        select(AutomationRun).where(AutomationRun.user_id == user.id).order_by(AutomationRun.id.desc())
    )
    return [run_json(row) for row in db.scalars(query)]
