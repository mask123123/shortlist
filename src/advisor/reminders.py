"""Deadline reminders: 14 and 3 days before. Only for users who texted REMIND and haven't opted out.

Run from a scheduler (e.g. a daily cron hitting POST /api/jobs/reminders).
"""
from __future__ import annotations

from datetime import date

from . import catalog, store
from .linq import LinqClient

WINDOWS = (14, 3)


def due(today: date | None = None) -> list[tuple[str, str, str, str]]:
    """(user_id, chat_id, slug, key) for every reminder that should go out now."""
    today = today or date.today()
    out = []
    for row in store.reminder_rows():
        p = catalog.by_slug(row["slug"])
        nd = p.next_deadline(today) if p else None
        if not nd:
            continue
        days = (nd[1] - today).days
        sent = row["sent"]
        for w in WINDOWS:
            key = f"{nd[1].isoformat()}:{w}"
            if days <= w and key not in sent:
                out.append((row["user_id"], row["chat_id"], row["slug"], key))
                break  # one reminder per program per run
    return out


async def run(today: date | None = None, client: LinqClient | None = None) -> int:
    client = client or LinqClient()
    sent = 0
    for uid, chat_id, slug, key in due(today):
        p = catalog.by_slug(slug)
        round_name, when = p.next_deadline(today)
        days = (when - (today or date.today())).days
        text = (f"⏰ {p.school} — {p.name}: {round_name} deadline is in {days} day"
                f"{'s' if days != 1 else ''} ({when:%b %-d}).\n{p.url or ''}").strip()
        if await client.send_text(chat_id, text):
            store.mark_reminder_sent(uid, slug, key)
            store.add_turn(uid, "advisor", text, text)
            sent += 1
    return sent
