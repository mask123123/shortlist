"""Offline regressions for projecting current catalog facts over stored historical alerts."""

from datetime import date, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

import catalog
import inbox
from storage import Application, Task
from test_workspace import client, signup

SLUG = "test-msc"
TODAY = datetime.now(inbox.LOCAL).date()
DAY = str(TODAY + timedelta(days=1))
NEXT = str(TODAY + timedelta(days=60))


@pytest.fixture
def source(client, monkeypatch):
    signup(client)
    program = dict(
        slug=SLUG,
        school="Example",
        name="MSc",
        url="https://example.com/",
        cycle="2027/28",
        verified_fields=["cycle", "deadlines"],
        deadlines=[{"date": DAY, "time": "12:00"}, {"date": NEXT}],
        next_deadline=DAY,
        monitor={"changed": []},
        evidence=[],
        status="verified",
    )
    source = {SLUG: program}
    monkeypatch.setattr(catalog, "_current", lambda: source)
    client.put("favorites/" + SLUG).raise_for_status()
    return source


def create(client, **changes):
    return client.post("applications", json={"slug": SLUG, **changes}).raise_for_status().json()


def run(client, action="favorite_deadlines"):
    return client.post("automations/run", json={"action": action}).raise_for_status().json()


def task(client):
    [row] = client.get("tasks").raise_for_status().json()
    return row


def test_catalog_change_masks_unconfirmed_dates_everywhere_without_destroying_history(client, source):
    app = create(client)
    assert app["deadline_origin"] == "catalog" and app["deadline"] == DAY and not app["needs_review"]
    path = f"applications/{app['id']}"
    assert client.patch(path, json={"deadline": DAY}).json()["deadline_origin"] == "catalog"
    initial = run(client)
    assert initial["created_count"] == 1
    alert = task(client)
    assert alert["due_date"] == DAY and alert["due_time"] == "12:00"
    assert len(client.get("calendar").json()) == 2
    source[SLUG]["monitor"]["changed"] = ["deadlines"]
    projected = task(client)
    assert projected["needs_review"] and "原文已变化" in projected["review_reason"]
    assert projected["due_date"] is projected["due_time"] is None
    assert projected["program_slug"] == SLUG
    assert projected["original_due_date"] == DAY and projected["original_due_time"] == "12:00"
    for current in (client.get("applications").json()[0], client.get(path).json()):
        assert current["tasks"] == [projected]
        assert current["deadline"] is None and current["original_deadline"] == DAY
        assert current["needs_review"] and current["deadline_origin"] == "catalog"
    assert not client.get("calendar").json()
    assert not client.get("calendar?start=" + DAY + "&end=" + DAY).json()
    brief = run(client, "briefing")
    assert "逾期 0 项，未来 7 天内 0 项" in brief["summary"]
    assert "待复核" in brief["summary"] and "原文已变化" in str(brief["items"])
    assert DAY not in str(brief["items"])
    assert client.get("automations/runs").json()[-1] == initial
    assert run(client)["created_count"] == 0

    # Unrelated edits from a form that returns null placeholders do not erase dates.
    patch = (
        client.patch(path, json={"deadline": None, "notes": "other change"}).raise_for_status().json()
    )
    assert patch["original_deadline"] == DAY and patch["needs_review"]
    route = f"tasks/{alert['id']}"
    edited = client.patch(route, json={"due_date": None, "due_time": None, "title": "verify"}).json()
    assert edited["original_due_date"] == DAY and edited["original_due_time"] == "12:00"
    with Session(client.app.state.engine) as db:
        assert db.get(Application, app["id"]).deadline == date.fromisoformat(DAY)
        row = db.get(Task, alert["id"])
        assert str(row.due_date) == DAY and row.due_time.hour == 12
    source[SLUG]["monitor"]["changed"] = []
    assert task(client)["due_date"] == DAY
    assert client.get(path).json()["deadline"] == DAY


def test_new_round_and_overdue_are_not_invalid_unless_the_origin_is_unverified(client, source):
    past = str(TODAY - timedelta(days=5))
    program = source[SLUG]
    program.update(next_deadline=past, deadlines=[{"date": past}, {"date": DAY}])
    assert run(client)["created_count"] == 1
    program.update(next_deadline=DAY, monitor={"changed": ["tuition"]})
    assert task(client)["due_date"] == past
    assert "逾期 1 项" in run(client, "briefing")["summary"]
    program["deadlines"] = [{"date": DAY}]
    assert "不在" in task(client)["review_reason"]
    assert "逾期 0 项" in run(client, "briefing")["summary"]
    assert run(client)["created_count"] == 1
    [old, new] = client.get("tasks").json()
    assert old["needs_review"] and new["due_date"] == DAY
    assert len(client.get("calendar").json()) == 1
    program["verified_fields"] = ["cycle"]
    assert all("依据" in row["review_reason"] for row in client.get("tasks").json())
    source.clear()
    assert all("找不到" in row["review_reason"] for row in client.get("tasks").json())


def test_intake_mismatch_and_far_future_reviews_do_not_count_as_upcoming(client, source):
    source[SLUG]["next_deadline"] = NEXT
    assert run(client)["created_count"] == 1
    assert not run(client, "briefing")["items"]
    client.put("profile", json={"intake": "2029 Fall"}).raise_for_status()
    assert "入学季" in task(client)["review_reason"]
    assert not client.get("calendar").json()
    assert "入学季" in str(run(client, "briefing")["items"])
    assert create(client)["deadline"] is None
    client.put("profile", json={"intake": "2027 Fall"}).raise_for_status()
    assert task(client)["due_date"] == NEXT
    source[SLUG]["evidence"] = [{"field": "cycle", "status": "changed"}]
    assert "原文已变化" in task(client)["review_reason"]


def test_manual_and_completed_tasks_are_preserved_and_override_deduplicates_both_rounds(client, source):
    assert run(client)["created_count"] == 1
    auto = task(client)
    route = "tasks/" + str(auto["id"])
    source[SLUG]["monitor"]["changed"] = ["cycle"]
    done = client.patch(route, json={"done": True, "due_date": None, "due_time": None}).json()
    assert done["done"] and done["due_date"] == DAY and done["due_time"] == "12:00"
    assert client.patch(route, json={"done": False}).json()["needs_review"]
    assert client.patch(route, json={"confirm_deadline": True}).status_code == 422
    override = client.patch(route, json={"due_date": NEXT, "due_time": "09:30"}).json()
    assert override["due_date"] == NEXT and override["due_time"] == "09:30"
    manual = client.post(
        "tasks", json={"title": auto["title"], "kind": "deadline", "due_date": DAY}
    ).json()
    assert manual["due_date"] == DAY
    assert len(client.get("calendar").json()) == 2
    source[SLUG]["monitor"]["changed"] = []
    assert run(client)["created_count"] == 0
    source[SLUG]["next_deadline"] = NEXT
    assert run(client)["created_count"] == 0
    source.clear()
    assert client.patch(route, json={"done": True}).json()["due_time"] == "09:30"
    assert client.patch(route, json={"done": False}).json()["due_date"] == NEXT


def test_time_change_requires_review_but_an_explicit_user_time_survives(client, source):
    assert run(client)["created_count"] == 1
    route = "tasks/" + str(task(client)["id"])
    source[SLUG]["deadlines"][0]["time"] = "10:00"
    assert "截止时刻" in task(client)["review_reason"]
    assert run(client)["created_count"] == 0
    source[SLUG]["deadlines"][0]["time"] = "12:00"
    assert client.patch(route, json={"due_time": "10:15"}).json()["due_time"] == "10:15"
    source.clear()
    assert task(client)["due_time"] == "10:15"
    assert client.get("calendar").json()[0]["time"] == "10:15"


def test_same_day_manual_confirmation_and_historical_keys(client, source):
    app = create(client)
    run(client)
    with Session(client.app.state.engine) as db:
        row = db.scalar(select(Task))
        row.source_key = f"favorite:{SLUG}:{DAY}"
        db.commit()
    assert run(client)["created_count"] == 0
    source[SLUG]["verified_fields"] = []
    assert task(client)["needs_review"]
    assert client.patch(f"applications/{app['id']}", json={"confirm_deadline": True}).status_code == 422
    for route, field in [
        (f"applications/{app['id']}", "deadline"),
        ("tasks/" + str(task(client)["id"]), "due_date"),
    ]:
        result = (
            client.patch(route, json={field: DAY, "confirm_deadline": True}).raise_for_status().json()
        )
        assert result[field] == DAY and not result.get("needs_review")
    assert client.get("applications").json()[0]["deadline_origin"] == "manual"
    assert len(client.get("calendar").json()) == 2
    source[SLUG]["verified_fields"] = ["deadlines"]
    assert run(client)["created_count"] == 0


def test_application_origins_and_legacy_records(client, source):
    app = create(client, deadline=None)
    assert app["deadline"] is None and app["deadline_origin"] == "manual"
    path = f"applications/{app['id']}"
    assert client.patch(path, json={"deadline": DAY}).json()["deadline_origin"] == "manual"
    source[SLUG]["monitor"]["changed"] = ["deadlines"]
    assert client.get(path).json()["deadline"] == DAY
    with Session(client.app.state.engine) as db:
        db.get(Application, app["id"]).deadline_origin = None
        db.commit()
    legacy = client.patch(path, json={"deadline": DAY, "status": "preparing"}).json()
    assert legacy["deadline"] == DAY and legacy["needs_review"] and legacy["deadline_origin"] is None
    [event] = client.get("calendar").json()
    assert event["needs_review"] and "未标明" in event["review_reason"] and event["date"] == DAY
    brief = run(client, "briefing")
    assert "未来 7 天内 0 项" in brief["summary"] and "待复核" in brief["summary"]
    updated = client.patch(path, json={"deadline": NEXT}).json()
    assert updated["deadline_origin"] == "manual" and not updated["needs_review"]


def test_listing_batches_catalog_reads_and_isolates_accounts(client, source, monkeypatch):
    app = create(client)
    with Session(client.app.state.engine) as db:
        owner = db.get(Application, app["id"]).user_id
        for n in range(30):
            db.add(
                Task(
                    user_id=owner,
                    title=f"task {n}",
                    application_id=app["id"],
                    source_key=f"favorite:fixture-{n}:{DAY}",
                    due_date=date.fromisoformat(DAY),
                )
            )
        db.commit()
    calls = []

    def provider():
        calls.append(True)
        return list(source.values())

    monkeypatch.setattr(inbox, "list_programs", provider)
    for endpoint in ("tasks", "applications", "calendar"):
        calls.clear()
        client.get(endpoint).raise_for_status()
        assert len(calls) == 1
    signup(client, "second")
    calls.clear()
    client.post("tasks", json={"title": "No catalog needed", "due_date": DAY}).raise_for_status()
    assert len(client.get("tasks").json()) == 1 and not calls
    assert not client.get("applications").json()


def test_explicit_application_changes_and_manual_dates_outlive_source_changes(client, source):
    auto = create(client)
    route = f"applications/{auto['id']}"
    assert client.patch(route, json={"deadline_origin": "manual"}).status_code == 422
    assert client.patch(route, json={"deadline": NEXT}).json()["deadline_origin"] == "manual"
    source[SLUG]["verified_fields"] = []
    assert client.get(route).json()["deadline"] == NEXT
    assert client.patch(route, json={"deadline": None}).json()["deadline"] is None
    client.delete(route).raise_for_status()
    manual = create(client, deadline=DAY)
    assert manual["deadline_origin"] == "manual" and not manual["needs_review"]
    assert client.get("calendar").json()[0]["date"] == DAY
    client.delete(f"applications/{manual['id']}").raise_for_status()
    assert create(client)["deadline"] is None
    assert run(client)["created_count"] == 0


def test_legacy_date_override_remains_manual_when_the_source_is_missing(client, source):
    assert run(client)["created_count"] == 1
    with Session(client.app.state.engine) as db:
        row = db.scalar(select(Task))
        row.source_key = f"favorite:{SLUG}:{DAY}"
        row.due_date = date.fromisoformat(NEXT)
        db.commit()
    source[SLUG]["monitor"]["changed"] = ["deadlines"]
    alert = task(client)
    assert alert["due_date"] == NEXT and not alert.get("needs_review")
    assert client.get("calendar").json()[0]["date"] == NEXT
    source[SLUG]["monitor"]["changed"] = []
    assert run(client)["created_count"] == 0
