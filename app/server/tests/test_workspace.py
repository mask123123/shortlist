"""Exercises the ASGI app using disposable SQLite and synthetic records only."""

from datetime import timedelta
import json
import secrets

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from accounts import COOKIE, digest
from catalog import list_programs
from main import create_app
from storage import Login, User, now

FIRST, SECOND = [item["slug"] for item in list_programs()[:2]]


@pytest.fixture
def client(monkeypatch, database):
    monkeypatch.setenv("INVITE_CODE", secrets.token_hex(16))
    monkeypatch.setenv("COOKIE_SECURE", "true")
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://app.example.com")
    api = create_app(database)
    with TestClient(api, base_url="https://api.example.com/api/v1/") as session:
        yield session


def credentials(client, username="alpha"):
    return dict(
        email=f"{username}@example.com",
        invite_code=client.app.state.invite_code,
        password=secrets.token_hex(16),
        name=username,
    )


def signup(client, username="alpha"):
    request = credentials(client, username)
    result = client.post("auth/register", json=request)
    assert result.status_code == 200, result.text
    return result.json()


def application(client, slug=FIRST):
    return client.post("applications", json={"slug": slug}).json()["id"]


def document(client, **extra):
    response = client.post("documents", json=dict(name="Sample", type="PS", **extra))
    assert response.status_code == 200
    return response.json()


def test_access_and_failure_responses(client):
    assert client.get("health").status_code == 200
    for route in ("auth/me", "profile", "programs", "applications", "favorites", "tasks", "documents"):
        assert client.get(route).status_code == 401
    body = credentials(client)
    bad = client.post("auth/register", json={**body, "invite_code": "bad"})
    assert bad.status_code == 403
    invalid = client.post("auth/register", json={**body, "password": "short"})
    assert invalid.status_code == 422
    assert "short" not in invalid.text and body["invite_code"] not in invalid.text
    assert (
        client.post(
            "auth/register", json=body, headers={"origin": "https://elsewhere.example.com"}
        ).status_code
        == 403
    )
    client.app.state.invite_code = ""
    assert client.post("auth/register", json=body).status_code == 403


def test_sessions_and_passwords(client):
    request = credentials(client, "BETA")
    result = client.post("auth/register", json=request, headers={"origin": "https://app.example.com"})
    assert result.status_code == 200
    assert set(result.json()) == {"name", "email", "id"}
    assert result.headers["access-control-allow-origin"] == "https://app.example.com"
    assert result.headers["cache-control"] == "no-store"
    for flag in ("httponly", "secure", "samesite=lax"):
        assert flag in result.headers["set-cookie"].lower()
    assert client.post("auth/register", json={**request, "email": "beta@example.com"}).status_code == 409
    token = client.cookies[COOKIE]
    with Session(client.app.state.engine) as db:
        assert db.scalar(select(User)).password_hash.startswith("$argon2id$")
        assert db.scalar(select(Login)).token_hash == digest(token)
    assert client.get("auth/me").json() == result.json()
    assert client.post("auth/logout").status_code == 200
    assert client.get("auth/me", headers={"cookie": f"{COOKIE}={token}"}).status_code == 401
    login = {"email": "beta@example.com", "password": request["password"]}
    assert (
        client.post("auth/login", json={**login, "password": secrets.token_hex(12)}).status_code == 401
    )
    assert client.post("auth/login", json=login).json() == result.json()
    with Session(client.app.state.engine) as db:
        db.scalar(select(Login)).expires_at = now() - timedelta(seconds=1)
        db.commit()
    assert client.get("auth/me").status_code == 401


def test_profile_and_simulation_do_not_mix(client):
    signup(client)
    assert not client.get("profile").json()["onboarded"]
    data = {
        "gpa": "3.6",
        "gpa_scale": 4,
        "fields": ["Finance"],
        "work_months": 12,
        "countries": ["Singapore"],
        "english_medium": True,
        "ielts": "",
        "onboarded": True,
        "sources": {"gpa": {"file": "sample", "excerpt": "3.6"}},
    }
    profile = client.put("profile", json=data).json()
    assert profile["gpa"] == 3.6 and profile["ielts"] is None
    assert client.put("profile", json={"gpa": 5}).status_code == 422
    assert client.put("profile", json={"user_id": 2}).status_code == 422
    assert client.put("profile", json={"ielts": 15}).status_code == 422
    matches = client.get("programs").json()
    assert len(matches) == 106
    simulated = client.post("matches", json={"profile": {"countries": ["Hong Kong"]}}).json()
    assert len(simulated) == len(matches)
    assert any(a["match"]["score"] != b["match"]["score"] for a, b in zip(simulated, matches))
    assert client.get("profile").json() == profile
    assert client.get("programs/no-such-program").status_code == 404


def test_cross_user_isolation(client):
    signup(client)
    aid = application(client)
    did = document(client)["id"]
    client.put(f"favorites/{FIRST}")
    client.put("profile", json={"major": "Secret"})
    tid = client.post("tasks", json={"application_id": aid, "title": "private"}).json()["id"]
    signup(client, "other")
    for route in ("applications", "favorites", "tasks", "documents"):
        assert client.get(route).json() == []
    assert "major" not in client.get("profile").json()
    other_app = application(client)
    other_doc = document(client)["id"]
    other_task = client.post("tasks", json={"title": "new"}).json()["id"]
    assert client.get(f"applications/{aid}").status_code == 404
    assert client.patch(f"applications/{aid}", json={"notes": "other"}).status_code == 404
    assert client.delete(f"applications/{aid}").status_code == 404
    assert client.delete(f"tasks/{tid}").status_code == 404
    assert client.patch(f"tasks/{tid}", json={"done": True}).status_code == 404
    assert client.patch(f"tasks/{other_task}", json={"application_id": aid}).status_code == 404
    assert client.post("tasks", json={"application_id": aid, "title": "x"}).status_code == 404
    assert (
        client.post("documents", json={"document_id": did, "name": "x", "type": "PS"}).status_code == 404
    )
    assert client.put(f"applications/{aid}/documents/{other_doc}").status_code == 404
    assert client.put(f"applications/{other_app}/documents/{did}").status_code == 404
    assert client.delete(f"applications/{other_app}/documents/{did}").status_code == 404


def test_application_lifecycle(client):
    signup(client)
    assert client.post("applications", json={"slug": "unknown"}).status_code == 404
    assert client.put(f"favorites/{FIRST}").json()["favorite"]
    client.put(f"favorites/{FIRST}")
    assert len(client.get("favorites").json()) == 1
    aid = application(client)
    assert application(client) == aid
    assert client.get(f"programs/{FIRST}").json()["application_id"] == aid
    record = f"applications/{aid}"
    assert client.patch(record, json={"status": "unauthorized"}).status_code == 422
    updated = client.patch(record, json={"status": "submitted", "deadline": "2027-01-19"}).json()
    assert updated["status"] == "submitted" and updated["deadline"] == "2027-01-19"
    assert client.post("tasks", json={"title": " "}).status_code == 422
    task = client.post(
        "tasks", json={"title": "follow up", "application_id": aid, "due_date": ""}
    ).json()
    assert client.patch(f"tasks/{task['id']}", json={"done": True}).json()["done"]
    assert client.get(record).json()["tasks"][0]["done"]
    doc = document(client)
    client.put(f"{record}/documents/{doc['id']}")
    assert client.delete(record).status_code == 200
    assert client.get("tasks").json() == []
    assert client.get("documents").json() == [doc]
    assert client.delete(f"favorites/{FIRST}").status_code == 200
    assert not client.get("favorites").json()


def test_version_binding_is_explicit_per_application(client):
    signup(client)
    a = f"applications/{application(client)}"
    b = f"applications/{application(client, SECOND)}"
    v1 = document(client, sha256="a" * 64, filename="/tmp/demo.pdf", size=11)
    assert v1["filename"] == "demo.pdf"
    client.put(f"{a}/documents/{v1['id']}")
    v2 = document(client, sha256="b" * 64, document_id=v1["id"])
    assert v2["version"] == 2 and v2["group_id"] == v1["group_id"]
    assert client.put(f"{b}/documents/{v2['id']}").json()["documents"] == [v2]
    assert client.get(a).json()["documents"] == [v1]
    assert client.put(f"{a}/documents/{v2['id']}").json()["documents"] == [v2]
    parallel = document(client)
    assert parallel["group_id"] != v2["group_id"]
    assert client.put(f"{a}/documents/{parallel['id']}").json()["documents"] == [v2, parallel]
    assert client.delete(f"{a}/documents/{v1['id']}").json()["documents"] == [v2, parallel]
    assert client.delete(f"{a}/documents/{v2['id']}").json()["documents"] == [parallel]
    assert client.get(b).json()["documents"] == [v2]
    for invalid in ({"size": -1}, {"sha256": "bad"}, {"content": "raw"}):
        assert (
            client.post("documents", json={"type": "PS", "name": "test", **invalid}).status_code == 422
        )


def test_application_dimensions_and_calendar(client):
    signup(client)
    aid = application(client)
    track = {
        "submission_status": "submitted",
        "payment_status": "waived",
        "decision_status": "pending",
        "interview_status": "scheduled",
        "materials_status": "partial",
        "application_number": "sample",
    }
    route = f"applications/{aid}"
    entered = client.patch(route, json={**track, "deadline": "2027-01-01"}).json()
    assert all(entered[key] == value for key, value in track.items())
    assert entered["status"] == "draft"
    assert client.patch(route, json={"payment_status": "submitted"}).status_code == 422
    assert client.post("tasks", json={"title": "test", "due_time": "24:99"}).status_code == 422
    task = dict(
        application_id=aid,
        title="Prepare interview",
        due_date="2027-01-02",
        due_time="09:15",
        kind="interview",
        notes="bring sample",
    )
    item = client.post("tasks", json=task).json()
    assert all(item[key] == value for key, value in task.items())
    ref = client.post(
        "recommenders",
        json=dict(application_id=aid, name="Test", email="t@example.com", deadline="2027-01-03"),
    ).json()
    assert ref["status"] == "planned"
    assert client.patch(f"recommenders/{ref['id']}", json={"status": "received"}).status_code == 200
    offer = client.post(
        "offers",
        json=dict(
            application_id=aid,
            deadline="2027-01-04",
            deposit="10500.01",
            currency="HKD",
            conditions="test",
        ),
    ).json()
    assert offer["deposit"] == 10500.01
    assert client.patch(f"offers/{offer['id']}", json={"deposit": -5}).status_code == 422
    assert client.patch(f"offers/{offer['id']}", json={"status": "accepted"}).status_code == 200
    assert len(client.get(f"offers?application_id={aid}").json()) == 1
    entries = client.get("calendar").json()
    assert [e["kind"] for e in entries] == ["application", "task", "recommender", "offer"]
    assert [e["done"] for e in entries] == [True, False, True, True]
    assert entries[1]["time"] == "09:15"
    assert client.get("calendar?start=2027-01-02&end=2027-01-03").json() == entries[1:3]
    assert client.get("calendar?start=2027-01-02&end=2027-01-01").status_code == 422
    assert client.delete(route).status_code == 200
    for resource in ("tasks", "recommenders", "offers", "calendar"):
        assert client.get(resource).json() == []


def test_essay_revisions_and_memory(client):
    signup(client)
    aid = application(client)
    markdown = "## Essay\n\n    Code  \n"
    essay = client.post(
        "essays", json=dict(application_id=aid, title="Statement", content=markdown)
    ).json()
    assert essay["version"] == 1 and essay["content"] == markdown
    route = f"essays/{essay['id']}"
    assert client.patch(route, json={"title": "Statement"}).json()["version"] == 1
    assert client.patch(route, json={"content": "updated", "version": 1}).json()["version"] == 2
    assert client.patch(route, json={"content": "stale", "version": 1}).status_code == 409
    versions = client.get(route + "/versions").json()
    assert [v["content"] for v in versions] == ["updated", markdown]
    assert client.patch(route, json={"content": versions[1]["content"]}).json()["version"] == 3
    memory = client.post("memories", json=dict(application_id=aid, title="Notes", content="A")).json()
    path = f"memories/{memory['id']}"
    assert client.patch(path, json={"category": "project"}).json()["category"] == "project"
    client.delete(f"applications/{aid}")
    assert client.get(path).json()["application_id"] is None
    assert client.get(route).json()["application_id"] is None
    assert client.delete(path).status_code == 200
    assert client.delete(route).status_code == 200
    assert client.get(route + "/versions").status_code == 404


def test_private_records_cannot_be_transferred_between_users(client):
    signup(client)
    aid = application(client)
    params = {
        "recommenders": {"name": "R"},
        "offers": {},
        "essays": {"title": "PS"},
        "memories": {"title": "Memo"},
    }
    records = {
        key: client.post(key, json={"application_id": aid, **data}).json()["id"]
        for key, data in params.items()
    }
    signup(client, "other")
    mine = application(client, SECOND)
    for key, data in params.items():
        path = f"{key}/{records[key]}"
        assert client.get(key).json() == []
        assert client.get(path).status_code == 404
        assert client.patch(path, json={"application_id": mine}).status_code == 404
        assert client.delete(path).status_code == 404
        assert client.post(key, json={"application_id": aid, **data}).status_code == 404
        item = client.post(key, json={"application_id": mine, **data}).json()["id"]
        assert client.patch(f"{key}/{item}", json={"application_id": aid}).status_code == 404
    assert client.get(f"essays/{records['essays']}/versions").status_code == 404


def test_auth_rate_limit_and_validation(client):
    for _ in range(15):
        assert (
            client.post("auth/register", json={**credentials(client), "invite_code": "no"}).status_code
            == 403
        )
    assert client.post("auth/register", json=credentials(client)).status_code == 429


def eml(
    body="Please provide additional documents by January 15, 2027.",
    *,
    subject="Request for additional documents",
    sender="admissions@cityu.edu.hk",
    html=False,
):
    from email.message import EmailMessage

    message = EmailMessage()
    message["From"] = sender
    message["To"] = "applicant@example.com"
    message["Date"] = "Mon, 14 Dec 2026 08:00:00 +0800"
    message["Subject"] = subject
    message.set_content(body, subtype="html" if html else "plain")
    message.add_attachment(b"private", maintype="application", subtype="pdf", filename="private.pdf")
    return message.as_bytes()


def import_eml(client, data):
    return client.post("inbox/import", content=data, headers={"content-type": "message/rfc822"})


def test_inbox_orders_by_mail_time_across_imports(client):
    signup(client)
    for subject, date in [
        ("Latest", "Tue, 18 May 2027 03:00:00 +0000"),
        ("Earlier", "Tue, 18 May 2027 09:00:00 +0800"),
        ("Same instant", "Tue, 18 May 2027 01:00:00 +0000"),
        ("Oldest", "Mon, 17 May 2027 00:00:00 +0000"),
        ("Undated", None),
    ]:
        header = f"Date: {date}\r\n" if date else ""
        raw = f"From: school@example.edu\r\nSubject: {subject}\r\n{header}\r\nNotice"
        assert import_eml(client, raw.encode()).status_code == 200

    rows = client.get("inbox").json()
    assert [row["subject"] for row in rows] == [
        "Latest",
        "Same instant",
        "Earlier",
        "Oldest",
        "Undated",
    ]


def test_mail_import_and_task_confirmation(client):
    signup(client)
    aid = application(client)
    raw = eml()
    result = import_eml(client, raw)
    assert result.status_code == 200, result.text
    draft = result.json()
    assert draft["application_id"] == aid and draft["category"] == "materials"
    assert draft["received_at"] == "2026-12-14T00:00:00Z"
    assert draft["due_date"] == "2027-01-15"
    assert "private" not in result.text
    assert client.get("tasks").json() == []
    assert client.get(f"applications/{aid}").json()["status"] == "draft"
    assert import_eml(client, raw).json()["duplicate"]
    assert len(client.get("inbox").json()) == 1
    path = f"inbox/{draft['id']}"
    assert (
        client.patch(path, json={"task_title": "Follow up", "due_date": "2027-01-12"}).status_code == 200
    )
    task = client.post(path + "/task").json()
    assert task["application_id"] == aid and task["due_date"] == "2027-01-12"
    assert client.post(path + "/task").json() == task
    assert client.get("tasks").json() == [task]
    assert client.get("inbox").json()[0]["task_id"] == task["id"]
    assert client.delete(path).status_code == 200
    assert client.get("inbox").json() == []
    assert client.get("tasks").json() == [task]
    draft = import_eml(client, raw).json()
    assert client.post(f"inbox/{draft['id']}/task").json() == task


def test_mail_boundaries_and_ambiguity(client):
    signup(client)
    aid = application(client)
    application(client, SECOND)
    raw = eml("请于 2027年1月19日之前提交材料。", subject="补件通知")
    draft = import_eml(client, raw).json()
    assert draft["due_date"] == "2027-01-19" and draft["application_id"] is None
    html = eml(
        "<script>private</script><p>Interview</p><b>By 19 January 2027</b>",
        subject=f"Interview for {list_programs()[0]['name']}",
        html=True,
    )
    parsed = import_eml(client, html).json()
    assert parsed["due_date"] == "2027-01-19" and parsed["application_id"] == aid
    assert parsed["category"] == "interview" and "private" not in parsed["summary"]
    ambiguous = eml("Please reply by 2027-01-03 and file by 2027-01-04.")
    assert import_eml(client, ambiguous).json()["due_date"] is None
    assert import_eml(client, b"not a message").status_code == 422
    assert import_eml(client, b"x" * (5 * 1024 * 1024 + 1)).status_code == 413
    assert client.post("inbox/import", json={}).status_code == 415
    signup(client, "second")
    assert client.get("inbox").json() == []
    path = f"inbox/{draft['id']}"
    assert client.post(path + "/task").status_code == 404
    assert client.patch(path, json={"status": "archived"}).status_code == 404
    assert client.delete(path).status_code == 404
    other = import_eml(client, raw).json()
    assert not other["duplicate"] and not other["application_id"]
    assert client.patch(f"inbox/{other['id']}", json={"application_id": aid}).status_code == 404


def test_automation_scope_and_idempotency(client, monkeypatch):
    from datetime import date
    import inbox

    signup(client)
    items = list_programs()[:2]
    # This test remains stable after the seeded cycle ends.
    date_string = str(date.today() + timedelta(days=10))
    items[0].update(
        next_deadline=date_string,
        verified_fields=["deadlines"],
        deadlines=[{"date": date_string, "time": "12:00"}],
    )
    items[1].update(next_deadline=None)
    monkeypatch.setattr(inbox, "list_programs", lambda: items)
    client.put(f"favorites/{FIRST}")
    client.put(f"favorites/{SECOND}")
    request = {"action": "favorite_deadlines"}
    assert client.post("automations/run", json={"action": "execute"}).status_code == 422
    assert client.post("automations/run", json={**request, "url": "example"}).status_code == 422
    assert client.post("automations/run", json=request).json()["created_count"] == 1
    assert client.post("automations/run", json=request).json()["created_count"] == 0
    tasks = client.get("tasks").json()
    assert len(tasks) == 1 and tasks[0]["due_time"] == "12:00"
    client.post("tasks", json={"title": "Important", "due_date": "2019-01-01"})
    summary = client.post("automations/run", json={"action": "briefing"}).json()
    assert "Important" in summary["items"][0]
    assert len(client.get("automations/runs").json()) == 3
    signup(client, "other")
    assert client.get("automations/runs").json() == []
    assert client.post("automations/run", json=request).json()["created_count"] == 0


def test_coaching_trials_use_only_fixed_examples(client, monkeypatch):
    import httpx

    def reject_network(*args, **kwargs):
        pytest.fail("A trial must never invoke any model provider")

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", reject_network)
    for key in ("NEBIUS_API_KEY", "LLM_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("OLLAMA_ENABLED", "false")
    assert client.get("coaching").status_code == 401
    signup(client)
    initial = client.get("coaching").json()
    assert initial["provider"] == "rules" and not initial["model_enabled"]
    assert [p["id"] for p in initial["providers"] if p["available"]] == ["rules"]
    assert initial["balance"] == 100 and len(initial["skills"]) >= 6
    for item in initial["skills"]:
        request = {"skill_id": item["id"], "trial": True, "assistant": item["assistants"][0]}
        one = client.post("coaching/run", json=request).json()
        two = client.post(
            "coaching/run",
            json={**request, "text": "sensitive-placeholder", "consent": True, "use_model": True},
        ).json()
        assert one == two and one["provider"] == "rules" and one["model_output"] is None
        assert one["feedback"] and one["questions"]
        if item["id"] == "concise":
            assert any("in order to" in reason for reason in one["feedback"])
    dashboard = client.get("coaching").json()
    assert len(dashboard["logs"]) == 2 * len(initial["skills"])
    assert "sensitive-placeholder" not in str(dashboard)
    assert not dashboard["ledger"] and dashboard["balance"] == 100
    assert dashboard["skills"] == initial["skills"]


def test_skill_entitlements_and_assistant_scopes(client):
    signup(client)
    route = "coaching/skills/evidence"
    install = {"action": "install", "assistant": "writer"}
    assert client.post(route, json=install).status_code == 403
    assert client.post(route, json={"action": "unlock", "price": 0}).status_code == 422
    assert client.post(route, json={"action": "unlock", "user_id": 2}).status_code == 422
    assert client.post("coaching/skills/foreign", json=install).status_code == 404
    assert (
        client.post(
            "coaching/skills/structure", json={"action": "install", "assistant": "planner"}
        ).status_code
        == 422
    )
    first = client.post(route, json={"action": "unlock"}).json()
    second = client.post(route, json={"action": "unlock"}).json()
    assert first == second and first["balance"] == 80 and first["ledger"][0]["amount"] == -20
    state = client.post(route, json=install).json()
    skill = next(s for s in state["skills"] if s["id"] == "evidence")
    assert skill["enabled"] == skill["installed"] == ["writer"]
    params = {"skill_id": "evidence", "text": "We worked together.", "assistant": "writer"}
    res = client.post("coaching/run", json=params)
    assert res.status_code == 200 and res.json()["provider"] == "rules"
    assert client.post("coaching/run", json={**params, "text": "  "}).status_code == 422
    assert client.post("coaching/run", json={**params, "assistant": "interview"}).status_code == 403
    assert client.post(route, json={"action": "disable", "assistant": "writer"}).status_code == 200
    assert client.post("coaching/run", json=params).status_code == 403
    assert client.post(route, json={"action": "enable", "assistant": "writer"}).status_code == 200
    assert client.post("coaching/run", json=params).status_code == 200
    assert (
        client.post(route, json={"action": "uninstall", "assistant": "writer"}).json()["balance"] == 80
    )
    assert client.post("coaching/run", json=params).status_code == 403
    assert client.post(route, json=install).json()["balance"] == 80
    signup(client, "second")
    clean = client.get("coaching").json()
    assert clean["balance"] == 100 and not clean["logs"] and not clean["ledger"]
    assert all(not s["installed"] for s in clean["skills"])
    assert client.post("coaching/run", json=params).status_code == 403


@pytest.mark.parametrize("language", [None, "zh-CN", "en"])
def test_explicit_model_opt_in_and_payload_minimization(client, monkeypatch, language):
    import httpx

    calls = []
    secret = secrets.token_hex(20)

    def model_mock(transport, request):
        calls.append(request)
        assert request.url.host == "fixture.invalid"
        assert request.headers["authorization"] == "Bearer " + secret
        assert b"sensitive-placeholder" not in request.content
        assert b"example.com" not in request.content
        system, rules = json.loads(request.content)["messages"]
        assert system["role"] == "system" and rules["role"] == "user"
        if language == "en":
            assert "Respond in English" in system["content"]
            assert "invent facts" in system["content"]
        else:
            assert "两步中文修改计划" in system["content"]
        return httpx.Response(200, json={"choices": [{"message": {"content": "Fixture only"}}]})

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", model_mock)
    for key in ("NEBIUS_API_KEY", "LLM_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("NEBIUS_BASE_URL", "https://fixture.invalid/v1")
    monkeypatch.setenv("NEBIUS_MODEL_ID", "fixture-1")
    signup(client)
    prefs = {"provider": "nebius", "model_enabled": True}
    assert client.patch("coaching/settings", json=prefs).status_code == 409
    assert (
        client.patch("coaching/settings", json={"api_key": "sensitive-placeholder"}).status_code == 422
    )
    monkeypatch.setenv("NEBIUS_API_KEY", secret)
    response = client.patch("coaching/settings", json=prefs)
    assert (
        response.status_code == 200
        and secret not in response.text
        and "fixture.invalid" not in response.text
    )
    assert (
        client.post(
            "coaching/skills/structure", json={"action": "install", "assistant": "writer"}
        ).status_code
        == 200
    )
    inputs = {
        "skill_id": "structure",
        "assistant": "writer",
        "text": "sensitive-placeholder x@example.com",
    }
    if language is not None:
        inputs["language"] = language
    invalid = {**inputs, "use_model": True, "consent": True, "language": "other"}
    assert client.post("coaching/run", json=invalid).status_code == 422
    assert client.post("coaching/run", json=inputs).json()["provider"] == "rules"
    assert client.post("coaching/run", json={**inputs, "use_model": True}).status_code == 403
    inputs.update(use_model=True, consent=True)
    assert client.post("coaching/run", json={**inputs, "trial": True}).json()["provider"] == "rules"
    assert not calls
    result = client.post("coaching/run", json=inputs)
    assert result.json()["model_output"] == "Fixture only" and len(calls) == 1
    runtime = result.json()["runtime"]
    assert runtime["model"] == "fixture-1" and runtime["latency_ms"] > 0
    assert runtime["tokens_per_sec"] is None
    state = client.get("coaching").text
    assert all(
        value not in state
        for value in (secret, "sensitive-placeholder", "Fixture only", "fixture.invalid")
    )
    assert client.patch("coaching/settings", json={"provider": "rules"}).json()["model_enabled"] is False
    assert client.post("coaching/run", json=inputs).status_code == 409 and len(calls) == 1
    signup(client, "second")
    assert client.get("coaching").json()["provider"] == "rules"


def test_local_model_refuses_cloud_forwarding_and_records_failure(client, monkeypatch):
    import httpx

    calls = []
    cloud = True

    def local_mock(transport, request):
        calls.append(request.url.path)
        assert request.url.host == "127.0.0.1" and request.url.port == 11434
        assert b"sensitive-placeholder" not in request.content
        if request.url.path == "/api/show":
            return httpx.Response(
                200, json={"model_info": {"size": "small"}, "remote_host": "remote" if cloud else ""}
            )
        assert request.url.path == "/api/chat"
        return httpx.Response(200, json={"message": {"content": "Local fixture"}})

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", local_mock)
    monkeypatch.setenv("OLLAMA_ENABLED", "true")
    monkeypatch.setenv("OLLAMA_MODEL", "fixture:cloud")
    signup(client)
    prefs = {"provider": "ollama", "model_enabled": True}
    assert client.patch("coaching/settings", json=prefs).status_code == 409
    monkeypatch.setenv("OLLAMA_MODEL", "fixture:4b")
    assert client.patch("coaching/settings", json=prefs).status_code == 200
    client.post("coaching/skills/concise", json={"action": "install", "assistant": "writer"})
    payload = {
        "skill_id": "concise",
        "assistant": "writer",
        "text": "sensitive-placeholder",
        "use_model": True,
        "consent": True,
    }
    assert client.post("coaching/run", json=payload).status_code == 502
    assert calls == ["/api/show"]
    assert client.get("coaching").json()["logs"][0]["status"] == "failed"
    cloud = False
    assert client.post("coaching/run", json=payload).json()["model_output"] == "Local fixture"
    assert calls == ["/api/show", "/api/show", "/api/chat"]


def test_session_switch_and_unmatched_intake(client):
    first = signup(client)
    second = signup(client, "bravo")
    assert first["id"] != second["id"]
    stale = {"x-shortlist-user": str(first["id"])}
    assert client.put("profile", headers=stale, json={"name": "wrong"}).status_code == 401
    logout = client.post("auth/logout", headers=stale)
    assert logout.status_code == 401 and "set-cookie" not in logout.headers
    assert client.get("auth/me").json()["id"] == second["id"]
    assert client.get("profile").json()["name"] == "bravo"
    client.put("profile", json={"intake": "2029 Fall"})
    client.put("favorites/hkust-msba")
    assert client.get("program-flags").json() == ["hkust-msba"]
    detail = client.get("programs/hkust-msba").json()
    assert not detail["cycle_applicable"] and detail["next_deadline"] is None
    assert client.post("applications", json={"slug": "hkust-msba"}).json()["deadline"] is None
    assert client.post("automations/run", json={"action": "favorite_deadlines"}).json()["items"] == []


def test_profile_bands_and_preserved_academic_evidence(client):
    signup(client)
    record = dict(
        ielts=6.5,
        ielts_date="2026-09-01",
        ielts_listening=7,
        ielts_reading=7,
        ielts_writing=6,
        ielts_speaking=6,
        skills="SQL",
        sources={"skills": {"file": "cv.txt", "excerpt": "SQL"}},
    )
    saved = client.put("profile", json=record)
    assert saved.status_code == 200
    assert saved.json()["ielts_min"] == 6
    assert client.put("profile", json={"ielts_speaking": 5.5}).json()["ielts_min"] == 5.5
    expected = client.get("profile").json()
    assert expected["skills"] == "SQL" and expected["sources"] == record["sources"]
    for invalid in [
        {"ielts_date": "2026-02-29"},
        {"ielts_date": "2026-13"},
        {"ielts_speaking": 6.25},
        {"ielts_min": 7},
        {"ielts_min": 6},
    ]:
        assert client.put("profile", json=invalid).status_code == 422
    response = client.post("matches", json={"profile": {"ielts_min": 7, "ielts": 7.5}})
    assert response.status_code == 200
    assert client.get("profile").json() == expected
    assert client.put("profile", json={"ielts_date": "2026-09"}).status_code == 200


def test_world_directory_and_private_tracking(client):
    assert client.get("qs/schools").status_code == 401
    assert client.get("qs/programs").status_code == 401
    signup(client)
    schools = client.get("qs/schools").json()
    assert schools["edition"] == 2027
    assert len(schools["schools"]) == 102
    assert sum(s["count"] for s in schools["schools"]) == schools["total"]
    assert {s["domain"] for s in schools["schools"] if s["rank"] == 100} == {
        "purdue.edu",
        "ucd.ie",
    }
    assert client.get("qs/programs?limit=81").status_code == 422
    assert client.get("qs/programs?offset=-1").status_code == 422
    assert client.get("qs/programs?domain=example.org").json()["total"] == 0
    assert (
        client.get(
            "qs/programs", params={"q": "剑桥", "country": "United Kingdom"}
        ).json()["total"]
        > 0
    )
    result = client.get("qs/programs?domain=ucl.ac.uk&limit=1").json()
    assert result["total"] > 100 and len(result["items"]) == 1
    item = result["items"][0]
    assert (
        item
        != client.get("qs/programs?domain=ucl.ac.uk&limit=1&offset=1").json()["items"][
            0
        ]
    )
    slug = item["slug"]
    assert slug.startswith("qs-")
    assert client.get("programs/qs-unrecognised").status_code == 404
    info = client.get("programs/" + slug).json()
    assert (
        info["status"] == "unverified"
        and not info["deadlines"]
        and not info["verified_fields"]
    )
    assert info["ielts"] is None and info["next_deadline"] is None
    assert len(client.get("programs").json()) == 106
    assert client.put("favorites/" + slug).json()["favorite"]
    assert [p["slug"] for p in client.get("favorites").json()] == [slug]
    app = client.post("applications", json={"slug": slug}).json()
    assert app["slug"] == slug and not app["deadline"]
    assert client.delete("favorites/" + slug).is_success
    assert client.get("programs").json()[-1]["application_id"] == app["id"]
    assert client.post("auth/logout").status_code == 200
    signup(client, "other")
    assert len(client.get("programs").json()) == 106
    assert not client.get("programs/" + slug).json()["application_id"]


def test_advisor_bridge(client, monkeypatch):
    import httpx

    calls = []
    monkeypatch.setenv("ADVISOR_ORIGIN", "http://127.0.0.1:8017")
    def share(transport, request):
        assert str(request.url) == "http://127.0.0.1:8017/api/sharing"
        assert "cookie" not in request.headers and "authorization" not in request.headers
        calls.append(request)
        return httpx.Response(200, json={"phone": None} if request.method == "GET" else {"ok": True})

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", share)
    grant = {"fields": {"applications": [{"slug": "cmu-mscf", "stage": "draft"}]},
             "consent": True, "code": "SL-" + "C"*32}
    assert client.post("sharing", json=grant).status_code == 401
    signup(client)
    assert client.get("sharing").json()["phone"] is None
    assert client.post("sharing", json={**grant, "consent": False}).status_code == 400
    bad = client.post("sharing", json={**grant, "fields": {"essay": "private"}})
    assert bad.status_code == 422 and "private" not in bad.text
    assert client.post("sharing", json=grant).json() == {"ok": True}
    assert len(calls) == 2 and json.loads(calls[-1].content) == grant


def test_shortlist_catalog(client, monkeypatch):
    from pathlib import Path
    path = Path(__file__).resolve().parents[3] / "data/programs.db"
    monkeypatch.setenv("CATALOG_DB", str(path))
    signup(client)
    rows = client.get("programs").json()
    assert len(rows) == len({p["slug"] for p in rows}) == 974
    assert any(p["verified_at"] for p in rows)
    cmu = next(p for p in rows if p["slug"] == "cmu-mscf")
    assert not cmu["verified_at"] and not cmu["next_deadline"]
    assert cmu["url"].startswith("https://")
    assert application(client, cmu["slug"])


def test_live_grant_tracks_only_selected_owned_records(client, monkeypatch):
    import httpx

    monkeypatch.setenv("WORKSPACE_BRIDGE_KEY", "k"*64)
    monkeypatch.setenv("ADVISOR_ORIGIN", "http://127.0.0.1:8017")
    calls = []
    def capture(transport, request):
        calls.append(request)
        return httpx.Response(200, json={"ok": True})

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", capture)
    signup(client)
    row_id = application(client)
    grant = {"code":"SL-"+"C"*32, "consent":True, "live":True,
             "fields":{"applications":[{"slug":FIRST,"stage":"draft"}]}}
    assert client.post("sharing", json=grant).is_success
    scope = json.loads(calls[0].content)["live"]
    headers = {key: value for key, value in calls[0].headers.items() if key.startswith("x-workspace-")}
    def read():
        return client.post("internal/progress", json=scope, headers=headers).json()
    assert client.post("internal/progress", json=scope).status_code == 403
    assert read() == [{"slug":FIRST,"stage":"draft"}]
    assert client.patch(f"applications/{row_id}", json={"submission_status":"submitted","notes":"private"}).is_success
    assert read() == [{"slug":FIRST,"stage":"submitted"}]
    assert client.delete(f"applications/{row_id}").is_success
    application(client)
    assert read() == []
    signup(client, "unrelated")
    assert client.post("sharing", json=grant).status_code == 400


def test_nebius_default_endpoint_and_speed(monkeypatch):
    import coaching
    import httpx

    for name in ("NEBIUS_BASE_URL", "NEBIUS_MODEL_ID", "LLM_MODEL"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("LLM_BASE_URL", "https://unused.invalid/v1")
    monkeypatch.setenv("NEBIUS_API_KEY", "fixture")

    def respond(transport, request):
        assert str(request.url) == "https://api.tokenfactory.nebius.com/v1/chat/completions"
        assert json.loads(request.content)["model"] == "openai/gpt-oss-120b"
        return httpx.Response(200, json={"choices":[{"message":{"content":"Plan"}}],
                                          "usage":{"completion_tokens":14}})

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", respond)
    result, runtime = coaching.model_advice("nebius", coaching.SKILLS["structure"], [], [], language="en")
    assert result == "Plan"
    assert runtime["tokens_per_sec"] == round(14000 / runtime["latency_ms"], 1)


def test_advisor_pulls_only_consented_preferences(client, monkeypatch):
    import httpx

    monkeypatch.setenv("WORKSPACE_BRIDGE_KEY", "k"*64)
    monkeypatch.setenv("ADVISOR_ORIGIN", "http://127.0.0.1:8017")
    calls = []
    def capture(transport, request):
        calls.append(request)
        return httpx.Response(200, json={"ok": True})
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", capture)
    signup(client)
    profile = dict(countries=["Hong Kong", "Singapore"], budget=420000, budget_currency="HKD",
                   gpa=3.6, notes="private", research="private", gre=320, major="Math")
    assert client.put("profile", json=profile).is_success
    grant = {"code":"SL-"+"C"*32, "consent":True, "fields":{}, "preferences":["countries","budget"]}
    for key in ("email", "notes", "research", "sources"):
        assert client.post("sharing", json={**grant, "preferences":[key]}).status_code == 422
    assert client.post("sharing", json=grant).is_success
    assert len(calls) == 1 and b'private' not in calls[0].content
    scope = json.loads(calls[0].content)["preferences"]
    headers = {k:v for k,v in calls[0].headers.items() if k.startswith("x-workspace-")}
    def pull():
        return client.post("internal/preferences", json=scope, headers=headers).json()
    assert client.post("internal/preferences", json=scope).status_code == 403
    assert client.post("internal/preferences", json={**scope,"owner":scope["owner"]+1}, headers=headers).status_code == 403
    assert pull()["profile"] == {"countries":["Hong Kong","Singapore"],"budget":420000,"budget_currency":"HKD"}
    assert pull()["fees"]["hkust-msba"] == [415000,"HKD"]
    assert client.put("profile", json={"countries":["UK"],"budget":None}).is_success
    assert pull()["profile"] == {"countries":["UK"]}


def test_sharing_uses_private_transport_and_public_link(client, monkeypatch):
    import httpx

    monkeypatch.setenv("ADVISOR_ORIGIN", "http://advisor.railway.internal:8000")
    monkeypatch.setenv("ADVISOR_PUBLIC_URL", "https://advisor.example.com/")
    monkeypatch.setenv("WORKSPACE_BRIDGE_KEY", "x" * 64)

    def status(transport, request):
        assert str(request.url) == "http://advisor.railway.internal:8000/api/sharing"
        assert request.headers["x-workspace-key"] == "x" * 64
        return httpx.Response(200, json={"phone": None, "can_sync": True})

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", status)
    signup(client)
    result = client.get("sharing")
    assert result.json()["url"] == "https://advisor.example.com"
    assert ".internal" not in result.text
