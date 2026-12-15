"""Private filing via the real ASGI routes, in-memory SQLite and a temporary Originals folder."""

from hashlib import sha256
from pathlib import Path
import re
import secrets

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from main import create_app
from storage import Essay

SCHOOL = {"school_name": "Example University", "program_name": "MSc Fixture Studies"}
SAMPLE = b"synthetic application document\n"


def register(client, name):
    result = client.post(
        "auth/register",
        json={
            "email": f"{name}@example.com",
            "password": secrets.token_hex(12),
            "invite_code": client.app.state.invite_code,
        },
    )
    result.raise_for_status()
    return result.json()


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    app = create_app("sqlite://")
    app.state.standalone = True
    app.state.invite_code = secrets.token_hex(16)
    app.state.secure_cookie = False
    with TestClient(app, base_url="http://testserver/api/v1/") as session:
        session.owner = register(session, "primary")
        yield session


def personal(client, **fields):
    response = client.post("applications/personal", json={**SCHOOL, **fields})
    response.raise_for_status()
    return response.json()


def document(client, data=SAMPLE, **fields):
    body = dict(name="Draft", filename="draft.txt", type="Other", sha256=sha256(data).hexdigest(), size=len(data))
    response = client.post("documents", json={**body, **fields})
    response.raise_for_status()
    return response.json()


def original_path(user, doc):
    key = sha256(f"{user['id']}|{user['email']}|{doc['sha256']}".encode()).hexdigest()
    return Path("Originals") / key


def test_personal_entries_stay_out_of_catalog_and_other_accounts(client):
    first = personal(client)
    assert re.fullmatch(r"personal-[0-9a-f]{32}", first["slug"])
    assert first["status"] == "draft" and first["deadline"] is None
    assert first["tasks"] == first["documents"] == []
    assert all(first[key] == value for key, value in SCHOOL.items())
    second = personal(client, program_name="Certificate in Fixtures", status="interview")
    assert second["slug"] != first["slug"] and second["status"] == "interview"
    assert client.get("applications").json() == [first, second]
    assert client.get(f"programs/{first['slug']}").status_code == 404
    assert client.put(f"favorites/{first['slug']}").status_code == 404
    assert client.post("applications", json={"slug": first["slug"]}).status_code == 404
    for changes in (
        {"school_name": "  "}, {"program_name": ""}, {"program_name": "x" * 241},
        {"status": "charged"}, {"slug": "custom"}, {"user_id": 100},
    ):
        assert client.post("applications/personal", json={**SCHOOL, **changes}).status_code == 422
    register(client, "second")
    assert not client.get("applications").json()
    assert client.get(f"applications/{first['id']}").status_code == 404
    assert client.patch(f"applications/{first['id']}", json={"status": "offer"}).status_code == 404
    assert personal(client)["slug"] != first["slug"]


def test_material_category_updates_version_family_only_and_preserves_binding(client):
    app = personal(client)
    first = document(client)
    second = document(client, b"revision", document_id=first["id"])
    unrelated = document(client)
    endpoint = f"documents/{second['id']}"
    app_path = f"applications/{app['id']}"
    client.put(f"{app_path}/documents/{first['id']}").raise_for_status()
    for invalid in ({"type": " "}, {"type": "x" * 101}, {"type": "CV", "filename": "replaced"}):
        assert client.patch(endpoint, json=invalid).status_code == 422
    updated = client.patch(endpoint, json={"type": "  PS  "})
    assert updated.json() == {**second, "type": "PS"}
    expected_first = {**first, "type": "PS"}
    assert client.get("documents").json() == [unrelated, updated.json(), expected_first]
    assert client.get(app_path).json()["documents"] == [expected_first]
    third = document(client, b"next", document_id=first["id"], type="PS")
    assert third["version"] == 3 and third["group_id"] == first["group_id"]
    register(client, "second")
    assert client.patch(endpoint, json={"type": "CV"}).status_code == 404
    assert not client.get("documents").json()


def test_original_requires_matching_user_standalone_and_integrity(client):
    doc = document(client, filename="../../input/private.txt")
    endpoint = f"documents/{doc['id']}/original"
    path = original_path(client.owner, doc)
    assert doc["filename"] == "private.txt"
    assert client.get(endpoint).status_code == 404
    path.parent.mkdir()
    path.write_bytes(SAMPLE)
    result = client.get(endpoint)
    assert result.status_code == 200 and result.content == SAMPLE
    assert result.headers["Content-Type"] == "application/octet-stream"
    assert result.headers["Content-Disposition"] == "attachment"
    assert result.headers["Cache-Control"] == "no-store"
    assert result.headers["X-Content-Type-Options"] == "nosniff"
    client.app.state.standalone = False
    assert client.get(endpoint).status_code == 404
    client.app.state.standalone = True
    for corrupted in (SAMPLE[:-1], b"X" * len(SAMPLE)):
        path.write_bytes(corrupted)
        result = client.get(endpoint)
        assert result.status_code == 404 and path.name not in result.text
    path.write_bytes(SAMPLE)
    other = register(client, "second")
    assert client.get(endpoint).status_code == 404
    identical = document(client)
    other_url = f"documents/{identical['id']}/original"
    assert original_path(other, identical) != path
    assert client.get(other_url).status_code == 404
    client.post("auth/logout").raise_for_status()
    assert client.get(endpoint).status_code == 401


def test_original_refuses_symlinks_and_invalid_metadata(client, tmp_path):
    doc = document(client)
    endpoint = f"documents/{doc['id']}/original"
    path = original_path(client.owner, doc)
    path.parent.mkdir()
    outside = tmp_path / "synthetic-content"
    outside.mkdir()
    target = outside / path.name
    target.write_bytes(SAMPLE)
    path.symlink_to(target)
    assert client.get(endpoint).status_code == 404
    path.unlink()
    path.parent.rmdir()
    path.parent.symlink_to(outside, target_is_directory=True)
    assert client.get(endpoint).status_code == 404
    assert target.read_bytes() == SAMPLE
    path.parent.unlink()
    path.parent.mkdir()
    for fields in ({"sha256": None}, {"size": None}, {"size": 0}, {"size": 52428801}):
        malformed = document(client, **fields)
        assert client.get(f"documents/{malformed['id']}/original").status_code == 404


def test_essay_import_is_idempotent_even_after_edit_without_replacing_revision(client):
    app = personal(client)
    source = document(client, type="PS")
    body = dict(
        source_document_id=source["id"], application_id=app["id"], title="Initial draft", content="Initial."
    )
    essay = client.post("essays", json=body).json()
    assert essay["version"] == 1 and essay["source_document_id"] == source["id"]
    endpoint = f"essays/{essay['id']}"
    edited = client.patch(endpoint, json={"version": 1, "content": "Edited by applicant."}).json()
    assert edited["version"] == 2
    repeat = client.post("essays", json={**body, "title": "Overwrite attempt", "application_id": None})
    assert repeat.json() == edited
    assert client.get("essays").json() == [edited]
    assert [r["content"] for r in client.get(endpoint + "/versions").json()] == [
        "Edited by applicant.", "Initial."
    ]
    later = document(client, b"revision", type="PS", document_id=source["id"])
    assert client.patch(endpoint, json={"source_document_id": later["id"]}).status_code == 422
    next_draft = client.post("essays", json={**body, "source_document_id": later["id"]}).json()
    assert next_draft["id"] != essay["id"]
    # The database also rejects a concurrent duplicate if two requests race past the lookup.
    with Session(client.app.state.engine) as db:
        db.add(Essay(user_id=client.owner["id"], title="Race", source_document_id=source["id"]))
        with pytest.raises(IntegrityError):
            db.commit()
    register(client, "second")
    assert client.post("essays", json={**body, "application_id": None}).status_code == 404
    assert client.get(endpoint + "/versions").status_code == 404
    assert not client.get("essays").json()


def test_drafts_without_original_remain_independent(client):
    drafts = [client.post("essays", json={"title": "New draft"}).json() for _ in range(2)]
    assert drafts[0]["id"] != drafts[1]["id"]
    assert all(item["source_document_id"] is None for item in drafts)
    assert client.post("essays", json={"title": "Bad", "source_document_id": 0}).status_code == 422
    assert client.post("essays", json={"title": "Missing", "source_document_id": 999}).status_code == 404


def test_reviewing_verbal_or_formal_offer_does_not_change_application(client):
    app = personal(client, status="submitted")
    body = dict(application_id=app["id"], kind="verbal", status="review")
    offer = client.post("offers", json=body).json()
    assert offer["kind"] == "verbal" and offer["status"] == "review" and offer["deposit"] is None
    endpoint = f"offers/{offer['id']}"
    formal = client.patch(endpoint, json={"kind": "formal"}).json()
    assert formal["kind"] == "formal" and formal["status"] == "review"
    assert client.get("offers", params={"application_id": app["id"]}).json() == [formal]
    assert client.patch(endpoint, json={"status": "verbal"}).status_code == 422
    assert client.post("offers", json={**body, "kind": "review"}).status_code == 422
    assert client.get(f"applications/{app['id']}").json() == app
    assert not client.get("tasks").json()
    register(client, "second")
    assert not client.get("offers").json()
    assert client.get(endpoint).status_code == 404
    assert client.patch(endpoint, json={"kind": "verbal"}).status_code == 404
    assert client.post("offers", json=body).status_code == 404
