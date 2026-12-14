import secrets
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from accounts import digest
from catalog import list_programs
from main import create_app
from storage import IntegrationAudit, IntegrationGrant, Task, now

SLUG = list_programs()[0]["slug"]


@pytest.fixture
def client(monkeypatch, database):
    monkeypatch.setenv("INVITE_CODE", secrets.token_hex(16))
    api = create_app(database)
    with TestClient(api, base_url="https://shortlist.example.com/api/v1/") as test:
        yield test


def sign_up(client):
    email = secrets.token_hex(6) + "@example.com"
    result = client.post(
        "auth/register",
        json={
            "email": email,
            "password": secrets.token_hex(12),
            "invite_code": client.app.state.invite_code,
        },
    )
    assert result.status_code == 200
    return email


def call(client, token, action, **arguments):
    return client.post(
        "integrations/mcp/call",
        headers={"authorization": "Bearer " + token},
        json={"action": action, **arguments},
    )


def test_grant_only_after_login_and_no_cookie_fallback(client):
    assert client.post("integrations", json={}).status_code == 401
    email = sign_up(client)
    assert client.post("integrations", json={"hours": 10000}).status_code == 422
    assert client.post("integrations", json={"task_write": "false"}).status_code == 422
    assert client.post("integrations/mcp/call", json={"action": "summary"}).status_code == 401
    issued = client.post("integrations", json={}).json()
    token = issued["token"]
    assert issued["grant"]["state"] == "active"
    assert call(client, token, "capabilities").json() == {
        "favorite_write": False,
        "task_write": False,
    }
    assert call(client, token, "add_favorite", slug=SLUG).status_code == 403
    assert call(client, token, "create_task", title="Private").status_code == 403
    assert call(client, token, "summary").json() == {"favorites": 0, "pending_tasks": 0}
    assert call(client, token, "summary", user_id=1).status_code == 422
    for action in ("delete_task", "payment", "open_portal", "read_profile", "documents"):
        assert call(client, token, action).status_code == 422
    data = call(client, token, "search_programs", query=SLUG)
    assert data.status_code == 200
    assert email not in data.text
    assert set(data.json()["programs"][0]) == {
        "slug",
        "school",
        "name",
        "field",
        "country",
        "status",
    }
    history = client.get("integrations")
    assert history.headers["cache-control"] == "no-store"
    assert token not in history.text and "Private" not in history.text
    assert sum(item["result"] == "denied" for item in history.json()["events"]) == 2
    with Session(client.app.state.engine) as db:
        assert db.scalar(select(IntegrationGrant)).token_hash == digest(token)


def test_revoke_expiry_and_tenant_isolation(client):
    sign_up(client)
    issued = client.post("integrations", json={"favorite_write": True}).json()
    token, grant = issued["token"], issued["grant"]["id"]
    for _ in range(2):
        assert call(client, token, "add_favorite", slug=SLUG).json()["saved"]
    assert call(client, token, "create_task", title="Private").status_code == 403
    assert call(client, token, "add_favorite", slug="does-not-exist").status_code == 404
    assert call(client, token, "summary").json()["favorites"] == 1
    client.cookies.clear()
    assert call(client, token, "list_favorites").json()["programs"][0]["slug"] == SLUG
    sign_up(client)
    assert client.get("integrations").json() == {"grants": [], "events": []}
    assert client.delete(f"integrations/{grant}").status_code == 404
    second = client.post("integrations", json={"task_write": True, "hours": 1}).json()
    other = second["token"]
    assert call(client, other, "list_favorites").json() == {"programs": []}
    assert call(client, other, "add_favorite", slug=SLUG).status_code == 403
    assert (
        call(client, other, "create_task", title="Draft", due_date="2027-01-12").status_code == 200
    )
    assert call(client, token, "summary").json()["pending_tasks"] == 0
    assert call(client, other, "summary").json()["pending_tasks"] == 1
    assert client.delete(f"integrations/{second['grant']['id']}").status_code == 200
    assert call(client, other, "create_task", title="Denied").status_code == 401
    with Session(client.app.state.engine) as db:
        assert db.scalar(select(Task)).title == "Draft"
        db.get(IntegrationGrant, grant).expires_at = now() - timedelta(seconds=1)
        db.commit()
    assert call(client, token, "summary").status_code == 401
    with Session(client.app.state.engine) as db:
        outcomes = set(db.scalars(select(IntegrationAudit.result)))
        assert {"expired", "revoked", "ok", "denied"} <= outcomes
