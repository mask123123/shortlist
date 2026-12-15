"""No external calls, user files, credentials or real GitHub CLI in these tests."""

import json
from pathlib import Path
import secrets
import subprocess

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import delete
from sqlalchemy.orm import Session

import local_github as gh
from main import create_app
from storage import Login

AUTH = "/api/v1/auth"
BASE = "/api/v1/github"
ACTOR = dict(id=41, login="example-student")
PRIVATE = secrets.token_hex(22)
ACCOUNT = dict(email="fixture@example.org", password=secrets.token_hex(12))
REPO = dict(
    owner={**ACTOR, "email": ACCOUNT["email"]},
    id=123,
    name="test-program",
    private=True,
    archived=False,
    language="TypeScript",
    permissions={"admin": True},
    description="Test fixture",
    updated_at="2026-10-07T17:11:52Z",
)


def register(client, **overrides):
    request = {**ACCOUNT, "invite_code": client.app.state.invite_code, "name": "Test", **overrides}
    response = client.post(AUTH + "/register", json=request)
    assert response.status_code == 200


@pytest.fixture
def client(tmp_path, monkeypatch):
    app = create_app("sqlite://")
    app.state.invite_code = secrets.token_hex(21)
    app.state.standalone = True
    app.state.secure_cookie = False
    home = tmp_path / "mac home"
    local = tmp_path / "workspace"
    local.mkdir()
    app.state.github = gh.GitHubLink(local, home)
    for key in (
        "GH_TOKEN",
        "GITHUB_TOKEN",
        "GH_HOST",
        "GH_DEBUG",
        "GH_CONFIG_DIR",
        "HTTPS_PROXY",
        "GIT_ASKPASS",
    ):
        monkeypatch.setenv(key, PRIVATE)
    monkeypatch.setattr(gh.GitHubLink, "_cli", lambda self: Path("/fake/gh"))
    with TestClient(app) as c:
        c.calls = []
        c.actor = {**ACTOR, "email": ACCOUNT["email"], "token": PRIVATE}
        c.repos = [REPO]
        c.override = None

        def run(args, **kw):
            assert args[:-1] == [
                "/fake/gh",
                "api",
                "--hostname",
                "github.com",
                "--method",
                "GET",
                "-H",
                "Accept: application/vnd.github+json",
            ]
            assert args[-1] in (gh.IDENTITY, gh.REPOSITORIES)
            assert kw["shell"] is False and kw["cwd"] == "/" and kw["timeout"] <= 12
            assert kw["stdin"] == kw["stderr"] == subprocess.DEVNULL
            env = kw["env"]
            assert env["HOME"] == str(home) and env["GH_PROMPT_DISABLED"] == "1"
            assert PRIVATE not in str((args, kw))
            assert c.app.state.invite_code not in str((args, kw))
            c.calls.append(args[-1])
            if c.override:
                return c.override(args[-1])
            data = c.actor if args[-1] == gh.IDENTITY else c.repos
            return subprocess.CompletedProcess(args, 0, json.dumps(data).encode(), b"")

        monkeypatch.setattr(gh.subprocess, "run", run)
        yield c


def connect(c):
    response = c.post(BASE + "/connect", json={"id": ACTOR["id"]})
    assert response.status_code == 200
    assert response.json()["account"] == ACTOR
    return response.json()


def test_local_auth_only(client):
    assert client.get(BASE).status_code == 401
    register(client)
    assert client.get(BASE, headers={"x-shortlist-user": "-1"}).status_code == 401
    assert (
        client.post(
            BASE + "/inspect", json={}, headers={"Origin": "https://evil.invalid"}
        ).status_code
        == 403
    )
    client.app.state.standalone = False
    assert client.get(BASE).json()["available"] is False
    for path, data in [("inspect", {}), ("connect", {"id": 41}), ("repositories", {})]:
        assert client.post(BASE + "/" + path, json=data).status_code == 403
    assert client.delete(BASE).status_code == 403
    assert not client.calls


def test_read_only_identity_persistence_selection_and_disconnect(client):
    register(client)
    state = client.get(BASE).json()
    assert state == dict(available=True, connected=False, account=None, checked_at=None)
    assert not client.calls
    assert client.post(BASE + "/inspect", json={}).json() == ACTOR
    assert client.get(BASE).json() == state
    assert client.post(BASE + "/repositories", json={}).status_code == 409
    linked = connect(client)
    svc = client.app.state.github
    assert svc.path.stat().st_mode & 0o777 == 0o600
    record = json.loads(svc.path.read_bytes())
    assert set(record) == {"owner", "account", "checked_at"}
    for secret in [PRIVATE, ACCOUNT["email"], client.app.state.invite_code]:
        assert secret not in str(record)
    client.app.state.github = gh.GitHubLink(svc.path.parent, svc.home)
    assert client.get(BASE).json() == linked
    assert client.calls == [gh.IDENTITY] * 2
    client.repos.append(
        dict(REPO, id=124, name="example-2", private=False, description="token: " + PRIVATE)
    )
    client.repos.append(
        dict(REPO, id=125, owner=dict(id=49, login="someone-else"), description=PRIVATE)
    )
    response = client.post(BASE + "/repositories", json={})
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    assert PRIVATE not in response.text and ACCOUNT["email"] not in response.text
    result = response.json()
    assert result["account"] == ACTOR and result["truncated"] is False
    assert result["repositories"] == [
        dict(
            id=123,
            name="test-program",
            private=True,
            archived=False,
            language="TypeScript",
            description="Test fixture",
            updated_at=REPO["updated_at"],
        ),
        dict(
            id=124,
            name="example-2",
            private=False,
            archived=False,
            language="TypeScript",
            description=None,
            updated_at=REPO["updated_at"],
        ),
    ]
    assert client.delete(BASE).json() == state
    assert not svc.path.exists() and client.delete(BASE).json() == state
    assert client.calls == [gh.IDENTITY, gh.IDENTITY, gh.IDENTITY, gh.REPOSITORIES, gh.IDENTITY]


def test_different_shortlist_accounts_cannot_use_the_same_connection(client):
    register(client)
    original = connect(client)
    register(client, email="another@example.org")
    assert not client.get(BASE).json()["connected"]
    for path, data in [("inspect", {}), ("connect", {"id": 41}), ("repositories", {})]:
        reply = client.post(BASE + "/" + path, json=data)
        assert reply.status_code == 409 and ACTOR["login"] not in reply.text
    assert client.delete(BASE).status_code == 409
    assert client.post(AUTH + "/login", json=ACCOUNT).status_code == 200
    assert client.get(BASE).json() == original
    client.app.state.invite_code = secrets.token_hex(14)
    assert client.get(BASE).json()["account"] is None
    assert client.calls == [gh.IDENTITY]


def test_cli_switches_before_or_during_read_never_leak_new_identity(client):
    register(client)
    assert client.post(BASE + "/connect", json={"id": 999}).status_code == 409
    previous = connect(client)
    client.actor = dict(id=99, login="do-not-expose")
    for path, data in [("inspect", {}), ("connect", {"id": 99}), ("repositories", {})]:
        r = client.post(BASE + "/" + path, json=data)
        assert r.status_code == 409 and "do-not-expose" not in r.text
    assert gh.REPOSITORIES not in client.calls
    replies = iter([ACTOR, [REPO], client.actor])
    client.override = lambda _: subprocess.CompletedProcess(
        [], 0, json.dumps(next(replies)).encode(), b""
    )
    failed = client.post(BASE + "/repositories", json={})
    assert failed.status_code == 409 and "do-not-expose" not in failed.text
    assert client.get(BASE).json() == previous


def test_rejects_remote_arguments_and_malformed_id_before_cli(client):
    register(client)
    for route, data in [
        ("inspect", {"host": "other.invalid"}),
        ("repositories", {"path": "/not-allowed"}),
        ("connect", {"id": True}),
        ("connect", {"id": 0}),
        ("connect", {"id": 1.5}),
        ("connect", {"id": "41"}),
        ("connect", {"id": 41, "token": PRIVATE}),
    ]:
        response = client.post(BASE + "/" + route, json=data)
        assert response.status_code == 422 and PRIVATE not in response.text
    assert not client.calls


def test_invalid_cli_responses_timeouts_and_file_errors_do_not_expose_secrets(client):
    register(client)
    for value in [
        b"null",
        b"{}",
        b"not-json",
        json.dumps(dict(id=41, login="invalid/name")).encode(),
    ]:
        client.override = lambda _, v=value: subprocess.CompletedProcess([], 0, v, PRIVATE.encode())
        assert client.post(BASE + "/inspect", json={}).status_code == 502
    for exc, status in [(subprocess.TimeoutExpired(PRIVATE, 12), 504), (OSError(PRIVATE), 503)]:

        def failed(_):
            raise exc

        client.override = failed
        response = client.post(BASE + "/inspect", json={})
        assert response.status_code == status and PRIVATE not in response.text
    client.override = lambda _: subprocess.CompletedProcess(
        [], 1, PRIVATE.encode(), PRIVATE.encode()
    )
    response = client.post(BASE + "/inspect", json={})
    assert response.status_code == 502 and PRIVATE not in response.text
    file = client.app.state.github.path
    file.write_text(PRIVATE)
    bad = client.get(BASE)
    assert bad.status_code == 409 and PRIVATE not in bad.text
    file.unlink()
    file.symlink_to(file.parent / "missing")
    assert client.delete(BASE).status_code == 409
    assert file.is_symlink()


def test_session_expiry_during_cli_and_concurrent_action_fail_closed(client):
    register(client)
    svc = client.app.state.github
    with svc.lock:
        assert client.post(BASE + "/inspect", json={}).status_code == 429

    def logout(_):
        with Session(client.app.state.engine) as db:
            db.execute(delete(Login))
            db.commit()
        return subprocess.CompletedProcess([], 0, json.dumps(ACTOR).encode(), b"")

    client.override = logout
    assert client.post(BASE + "/connect", json={"id": 41}).status_code == 401
    assert not svc.path.exists()


def test_only_most_recent_page_is_returned_with_limit_flag(client):
    register(client)
    connect(client)
    client.repos = [dict(REPO, id=i + 1) for i in range(100)]
    reply = client.post(BASE + "/repositories", json={}).json()
    assert len(reply["repositories"]) == 100
    assert reply["truncated"] is True
    client.repos.append(REPO)
    assert client.post(BASE + "/repositories", json={}).status_code == 502


def test_cli_resolution_uses_fixed_mac_paths_instead_of_process_path(monkeypatch, tmp_path):
    link = gh.GitHubLink(tmp_path, tmp_path / "fake-home")
    searched = []

    def is_file(path):
        searched.append(path)
        return False

    monkeypatch.setenv("PATH", "/fake-path")
    monkeypatch.setattr(Path, "is_file", is_file)
    with pytest.raises(HTTPException) as error:
        link._cli()
    assert error.value.status_code == 503
    assert searched == [
        Path("/opt/homebrew/bin/gh"),
        Path("/usr/local/bin/gh"),
        tmp_path / "fake-home/.local/bin/gh",
    ]
