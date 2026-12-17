"""App state in SQLite: users and their profiles, conversation turns, watchlists.

Users are keyed by a hashed ID (see privacy.user_id); no phone numbers are stored.
"""
from __future__ import annotations

import json
import sqlite3
import threading
from datetime import datetime, timezone

from .config import settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS pairing_codes (
    uid TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS handoff_codes (    -- web chat -> iMessage, see handoff.py
    uid TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_links (
    handle TEXT PRIMARY KEY, uid TEXT UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS shared_profiles (
    uid TEXT PRIMARY KEY, sealed BLOB NOT NULL, granted_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
    id          TEXT PRIMARY KEY,           -- u_<24 hex>
    channel     TEXT NOT NULL,              -- linq | web
    chat_id     TEXT,                       -- Linq chat to reply into
    profile     TEXT NOT NULL DEFAULT '{}', -- JSON, see profile.Profile
    opted_out   INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    last_seen   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS turns (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       TEXT NOT NULL REFERENCES users(id),
    role          TEXT NOT NULL,            -- user | advisor
    text          TEXT NOT NULL,            -- raw, used as LLM context only
    text_redacted TEXT NOT NULL,            -- what the public mirror shows
    created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS turns_user ON turns(user_id, id);
CREATE TABLE IF NOT EXISTS seen_events (
    event_id    TEXT PRIMARY KEY,           -- Linq retries are at-least-once
    created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS watchlist (
    user_id     TEXT NOT NULL REFERENCES users(id),
    slug        TEXT NOT NULL,              -- catalog program slug
    reminders   INTEGER NOT NULL DEFAULT 0, -- 1 if the user asked for deadline reminders
    sent        TEXT NOT NULL DEFAULT '[]', -- JSON list of reminder keys already sent
    PRIMARY KEY (user_id, slug)
);
CREATE TABLE IF NOT EXISTS replies (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    channel     TEXT NOT NULL,
    total_ms    INTEGER NOT NULL,   -- message received -> first reply bubble accepted by Linq
    used_llm    INTEGER NOT NULL,
    created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS llm_calls (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    model       TEXT, latency_ms INTEGER, tokens_per_sec REAL,
    created_at  TEXT NOT NULL
);
"""

_lock = threading.RLock()  # Writers call db() while holding this lock.
_conn: sqlite3.Connection | None = None


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def db() -> sqlite3.Connection:
    global _conn
    with _lock:
        if _conn is None:
            settings.db_path.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(settings.db_path, check_same_thread=False)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL")
            conn.executescript(SCHEMA)
            _conn = conn
        return _conn



def reset_for_tests(path) -> None:
    global _conn
    _conn = None
    object.__setattr__(settings, "db_path", path)


# ---- events -------------------------------------------------------------

def first_time_seen(event_id: str | None) -> bool:
    """True the first time an event ID arrives; False for Linq retries."""
    if not event_id:
        return True
    with _lock:
        cur = db().execute(
            "INSERT OR IGNORE INTO seen_events(event_id, created_at) VALUES (?, ?)", (event_id, now())
        )
        db().commit()
        return cur.rowcount == 1


# ---- users --------------------------------------------------------------

def upsert_user(uid: str, channel: str, chat_id: str | None = None) -> sqlite3.Row:
    with _lock:
        db().execute(
            """INSERT INTO users(id, channel, chat_id, created_at, last_seen) VALUES (?,?,?,?,?)
               ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen,
               chat_id=COALESCE(excluded.chat_id, users.chat_id)""",
            (uid, channel, chat_id, now(), now()),
        )
        db().commit()
    return get_user(uid)


def get_user(uid: str) -> sqlite3.Row | None:
    return db().execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()


def save_profile(uid: str, profile: dict) -> None:
    with _lock:
        db().execute("UPDATE users SET profile=? WHERE id=?", (json.dumps(profile), uid))
        db().commit()


def set_opted_out(uid: str, value: bool) -> None:
    with _lock:
        db().execute("UPDATE users SET opted_out=? WHERE id=?", (int(value), uid))
        db().commit()


# ---- turns --------------------------------------------------------------

def add_turn(uid: str, role: str, text: str, redacted: str) -> None:
    with _lock:
        db().execute(
            "INSERT INTO turns(user_id, role, text, text_redacted, created_at) VALUES (?,?,?,?,?)",
            (uid, role, text, redacted, now()),
        )
        db().commit()


def recent_turns(uid: str, limit: int = 8) -> list[dict]:
    rows = db().execute(
        "SELECT role, text FROM turns WHERE user_id=? ORDER BY id DESC LIMIT ?", (uid, limit)
    ).fetchall()
    return [dict(r) for r in reversed(rows)]


def public_mirror(limit: int = 5) -> list[dict]:
    """Latest turns across all iMessage users, redacted, for the companion page."""
    rows = db().execute(
        """SELECT t.user_id, t.role, t.text_redacted AS text, t.created_at
           FROM turns t JOIN users u ON u.id = t.user_id
           WHERE u.channel = 'linq' ORDER BY t.id DESC LIMIT ?""",
        (limit,),
    ).fetchall()
    return [
        {"user": r["user_id"][:8], "role": r["role"], "text": r["text"], "at": r["created_at"]}
        for r in reversed(rows)
    ]


# ---- watchlist ----------------------------------------------------------

def watch(uid: str, slugs: list[str], reminders: bool) -> None:
    with _lock:
        for s in slugs:
            db().execute(
                """INSERT INTO watchlist(user_id, slug, reminders) VALUES (?,?,?)
                   ON CONFLICT(user_id, slug) DO UPDATE SET reminders=MAX(reminders, excluded.reminders)""",
                (uid, s, int(reminders)),
            )
        db().commit()


def watchlist(uid: str) -> list[str]:
    return [r["slug"] for r in db().execute("SELECT slug FROM watchlist WHERE user_id=?", (uid,))]


def reminder_rows() -> list[sqlite3.Row]:
    return db().execute(
        """SELECT w.user_id, w.slug, w.sent, u.chat_id FROM watchlist w JOIN users u ON u.id=w.user_id
           WHERE w.reminders=1 AND u.opted_out=0 AND u.channel='linq' AND u.chat_id IS NOT NULL"""
    ).fetchall()


def mark_reminder_sent(uid: str, slug: str, key: str) -> None:
    with _lock:
        row = db().execute("SELECT sent FROM watchlist WHERE user_id=? AND slug=?", (uid, slug)).fetchone()
        sent = json.loads(row["sent"]) if row else []
        sent.append(key)
        db().execute("UPDATE watchlist SET sent=? WHERE user_id=? AND slug=?", (json.dumps(sent), uid, slug))
        db().commit()


# ---- LLM runtime proof (Nebius badge) ------------------------------------

def log_llm_call(model: str, latency_ms: int, tokens_per_sec: float | None) -> None:
    with _lock:
        db().execute(
            "INSERT INTO llm_calls(model, latency_ms, tokens_per_sec, created_at) VALUES (?,?,?,?)",
            (model, latency_ms, tokens_per_sec, now()),
        )
        db().commit()


def last_llm_call() -> dict | None:
    r = db().execute("SELECT * FROM llm_calls ORDER BY id DESC LIMIT 1").fetchone()
    return dict(r) if r else None


def log_reply(channel: str, total_ms: int, used_llm: bool) -> None:
    with _lock:
        db().execute("INSERT INTO replies(channel, total_ms, used_llm, created_at) VALUES (?,?,?,?)",
                     (channel, total_ms, int(used_llm), now()))
        db().commit()


def reply_stats(channel: str = "linq", window: int = 50) -> dict | None:
    """Real end-to-end reply times for AI-generated replies (no synthetic data)."""
    rows = [r["total_ms"] for r in db().execute(
        "SELECT total_ms FROM replies WHERE channel=? AND used_llm=1 ORDER BY id DESC LIMIT ?", (channel, window))]
    if not rows:
        return None
    s = sorted(rows)
    return {"last_ms": rows[0], "median_ms": s[len(s) // 2], "n": len(s),
            "under_2s": round(sum(x < 2000 for x in s) / len(s), 2)}
