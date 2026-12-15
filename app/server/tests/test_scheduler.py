"""Opt-in, isolation, retries, and concurrent workers. Only disposable test databases."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
import os
from pathlib import Path
import secrets
import subprocess
import sys
from threading import Barrier

from fastapi.testclient import TestClient
import pytest

import inbox
from main import create_app
import scheduler
from storage import Task


SCHEDULES = "automations/schedules"
BRIEFING = SCHEDULES + "/briefing"
FAVORITES = SCHEDULES + "/favorite_deadlines"


@pytest.fixture
def client(monkeypatch, database, tmp_path):
    monkeypatch.setenv("INVITE_CODE", secrets.token_hex(24))
    # A file gives each concurrent SQLite worker its own connection, as in the desktop app.
    if database == "sqlite://":
        database = f"sqlite:///{tmp_path / 'test.sqlite'}"
    with TestClient(create_app(database), base_url="https://api.example.com/api/v1/") as session:
        yield session


@pytest.fixture
def clock(monkeypatch):
    simulated = [datetime(2031, 4, 7, 8, 59, tzinfo=inbox.LOCAL)]
    monkeypatch.setattr(scheduler, "local_now", lambda: simulated[0])
    return simulated


def register(client, name="scheduler"):
    login = {"email": name + "@example.com", "password": secrets.token_hex(16)}
    assert client.post(
        "auth/register", json={**login, "invite_code": client.app.state.invite_code}
    ).is_success
    return login


def switch(client, time="09:00", enabled=True, url=BRIEFING):
    response = client.put(url, json={"time": time, "enabled": enabled})
    assert response.is_success, response.text
    return next(plan for plan in response.json() if url.endswith(plan["action"]))


def test_requires_opt_in_and_validates_action(client, clock):
    assert client.get(SCHEDULES).status_code == 401
    register(client)
    defaults = client.get(SCHEDULES).json()
    assert [p["action"] for p in defaults] == ["briefing", "favorite_deadlines"]
    assert all(not p["enabled"] and not p["history"] for p in defaults)
    valid = dict(enabled=True, time="00:00")
    for data in (
        {"time": "24:01"},
        {"time": "9:00"},
        {"time": "23:60"},
        {"enabled": "true"},
        {"command": "test"},
    ):
        assert client.put(BRIEFING, json={**valid, **data}).status_code == 422
    assert client.put(SCHEDULES + "/email", json=valid).status_code == 422
    switch(client, "00:00", False)
    assert not scheduler.run_due(client.app.state.engine)["success"]
    assert not client.get("automations/runs").json()


def test_hong_kong_day_resume_and_owner_isolation(client, clock):
    register(client)
    assert switch(client)["history"] == []
    engine = client.app.state.engine
    clock[0] += timedelta(minutes=1)
    assert scheduler.run_due(engine)["success"] == 1
    assert scheduler.run_due(engine)["success"] == 0
    # A time edit, pause, or same-day re-enable cannot create a second receipt.
    assert len(switch(client, "07:15")["history"]) == 1
    assert not switch(client, enabled=False)["enabled"]
    runs = client.get("automations/runs").json()
    event = switch(client)["history"][0]
    assert event["status"] == "success" and event["run_id"] == runs[0]["id"]
    assert event["local_day"] == "2031-04-07"
    switch(client, enabled=False)
    clock[0] += timedelta(days=3)
    assert scheduler.run_due(engine)["success"] == 0
    assert [e["local_day"] for e in switch(client)["history"]] == ["2031-04-10", "2031-04-07"]
    client.post("auth/logout")
    register(client, "another")
    assert not client.get("automations/runs").json()
    assert all(not p["enabled"] and not p["history"] for p in client.get(SCHEDULES).json())
    assert len(switch(client)["history"]) == 1


def test_failure_rolls_back_and_records_redacted_receipt(client, clock, monkeypatch):
    register(client)

    def failure(db, user):
        db.add(Task(user_id=user.id, title="incomplete"))
        db.flush()
        raise ValueError("private sentence")

    monkeypatch.setattr(inbox, "briefing", failure)
    event = switch(client, "00:00")["history"][0]
    assert event["status"] == "failed" and event["run_id"] is None
    assert "private sentence" not in str(event)
    assert not client.get("tasks").json() and not client.get("automations/runs").json()
    assert not scheduler.run_due(client.app.state.engine)["failed"]


def test_favorites_deduplicated_by_deadline_across_days(client, clock, monkeypatch):
    register(client)
    program = dict(
        inbox.list_programs()[0],
        verified_fields=["deadlines"],
        next_deadline="2031-06-01",
        deadlines=[dict(date="2031-06-01", time="12:00")],
    )
    assert client.put("favorites/" + program["slug"]).is_success
    monkeypatch.setattr(inbox, "list_programs", lambda: [program])
    monkeypatch.setattr(inbox, "applicable_cycle", lambda *_: True)
    assert switch(client, "00:00", url=FAVORITES)["history"][0]["status"] == "success"
    clock[0] += timedelta(days=1)
    assert scheduler.run_due(client.app.state.engine)["success"] == 1
    assert [run["created_count"] for run in client.get("automations/runs").json()] == [0, 1]
    assert len(client.get("tasks").json()) == 1


def test_worker_contention(client, clock):
    register(client)
    assert not switch(client)["history"]
    clock[0] += timedelta(minutes=1)
    barrier = Barrier(8)

    def worker(_):
        barrier.wait(timeout=8)
        return scheduler.run_due(client.app.state.engine)

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(worker, range(8)))
    assert sum(r["success"] for r in results) == 1
    assert not any(r["failed"] for r in results)
    assert len(client.get("automations/runs").json()) == 1


def test_resume_session_or_daemon(client, clock):
    login = register(client)
    assert not switch(client)["history"]
    assert client.post("auth/logout").is_success
    clock[0] += timedelta(minutes=1)
    assert client.post("auth/login", json=login).is_success
    db = client.app.state.engine
    if db.dialect.name == "sqlite":
        assert len(client.get("automations/runs").json()) == 1
        clock[0] += timedelta(days=1)
        assert client.get("auth/me").is_success
        assert len(client.get("automations/runs").json()) == 2
    else:
        assert not client.get("automations/runs").json()
        assert scheduler.run_due(db)["success"] == 1


def test_cli_runs_enabled_schedules_only(client, clock):
    register(client)
    assert not switch(client)["history"]
    # Give the synthetic account a receipt for yesterday. The CLI uses today's real clock.
    clock[0] = datetime.now(inbox.LOCAL) - timedelta(days=1)
    assert len(switch(client, "00:00")["history"]) == 1
    url = client.app.state.engine.url.render_as_string(hide_password=False)
    for expected in (1, 0):
        result = subprocess.run(
            [sys.executable, "-m", "scheduler", "--once"],
            env={**os.environ, "DATABASE_URL": url},
            cwd=Path(__file__).resolve().parents[1],
            capture_output=True,
            text=True,
            timeout=30,
        )
        assert result.returncode == 0 and f"completed={expected} failed=0" in result.stdout
    assert len(client.get("automations/runs").json()) == 2
