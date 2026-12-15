"""Use only disposable local databases and short-lived loopback ASGI workers."""

from contextlib import contextmanager
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time

from alembic import command
from alembic.config import Config
import httpx
import pytest
from sqlalchemy import inspect, text

from storage import database_engine

ROOT = Path(__file__).resolve().parents[1]

# Exit only the isolated API child after a real write, before it can commit.
# The parent pytest process owns the temporary DB and clean restart.
CHILD = """
import os, socket, sys, uvicorn
from pathlib import Path
import inbox
from main import app
from storage import Task

def crash_before_commit(db,user):
    db.add(Task(user_id=user.id, title="must be rolled back"))
    db.flush()
    os._exit(77)

if sys.argv[2]=="crash":
    inbox.briefing=crash_before_commit
listener=socket.socket()
listener.bind(("127.0.0.1",0))
Path(sys.argv[1]).write_text(str(listener.getsockname()[1]))
uvicorn.Server(uvicorn.Config(app,access_log=False,log_level="warning")).run(sockets=[listener])
"""


@contextmanager
def server(client, url, key, tmp_path, phase):
    port_file = tmp_path / (phase + ".port")
    worker = subprocess.Popen(
        [sys.executable, "-c", CHILD, str(port_file), phase],
        cwd=ROOT,
        env={**os.environ, "DATABASE_URL": url, "INVITE_CODE": key, "COOKIE_SECURE": "false"},
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            assert worker.poll() is None, "Temporary API exited before readiness"
            if port_file.exists() and (port := port_file.read_text()).isdigit():
                base = f"http://127.0.0.1:{port}/api/v1/"
                try:
                    ready = client.get(base + "health", timeout=0.4).is_success
                except httpx.TransportError:
                    ready = False
                if ready:
                    yield base, worker
                    return
            time.sleep(0.05)
        pytest.fail("Temporary API readiness deadline exceeded")
    finally:
        if worker.poll() is None:
            worker.terminate()
            try:
                worker.wait(timeout=5)
            except subprocess.TimeoutExpired:
                worker.kill()
                worker.wait(timeout=5)


def test_service_crash_rolls_back_and_replay_is_safe(database, tmp_path):
    url = f"sqlite:///{tmp_path/'reboot.sqlite'}" if database == "sqlite://" else database
    invite = secrets.token_urlsafe(24)
    plan = {"time": "00:00", "enabled": True}
    route = "automations/schedules/briefing"
    with httpx.Client(trust_env=False, timeout=8) as client:
        with server(client, url, invite, tmp_path, "crash") as (base, worker):
            data = {
                "invite_code": invite,
                "email": "restart@example.com",
                "password": secrets.token_urlsafe(24),
            }
            client.post(base + "auth/register", json=data).raise_for_status()
            client.post(base + "tasks", json={"title": "committed"}).raise_for_status()
            with pytest.raises(httpx.TransportError):
                client.put(base + route, json=plan)
            assert worker.wait(timeout=5) == 77
        with server(client, url, invite, tmp_path, "restart") as (base, _):
            # Reuse the session cookie. The schedule was saved before execution began.
            schedule = client.get(base + "automations/schedules").raise_for_status().json()[0]
            assert schedule["enabled"] and not schedule["history"]
            assert client.get(base + "automations/runs").json() == []
            assert [t["title"] for t in client.get(base + "tasks").json()] == ["committed"]
            for _ in range(2):
                replay = client.put(base + route, json=plan).raise_for_status().json()[0]["history"]
                assert len(replay) == 1 and replay[0]["status"] == "success"
            assert len(client.get(base + "automations/runs").json()) == 1


def test_migrations_preserve_existing_user(database, tmp_path):
    url = f"sqlite:///{tmp_path/'migration.sqlite'}" if database == "sqlite://" else database
    engine = database_engine(url)
    cfg = Config(str(ROOT / "alembic.ini"))
    try:
        with engine.begin() as db:
            cfg.attributes["connection"] = db
            # The disposable PostgreSQL fixture starts at head. SQLite starts empty.
            command.upgrade(cfg, "head")
            command.check(cfg)
            command.downgrade(cfg, "base")
            assert set(inspect(db).get_table_names()) <= {"alembic_version"}
            command.upgrade(cfg, "0005")
            db.execute(
                text(
                    "INSERT INTO users (email,name,password_hash,profile,created_at) VALUES (:mail,'fixture','invalid','{}',CURRENT_TIMESTAMP)"
                ),
                {"mail": "migrate@example.com"},
            )
            command.upgrade(cfg, "head")
            command.check(cfg)
            assert {"daily_schedules", "schedule_events", "progress_signals"} <= set(
                inspect(db).get_table_names()
            )
            assert db.scalar(text("SELECT count(*) FROM daily_schedules")) == 0
            assert db.scalar(text("SELECT count(*) FROM progress_signals")) == 0
            assert db.scalar(text("SELECT email FROM users")) == "migrate@example.com"
    finally:
        engine.dispose()
