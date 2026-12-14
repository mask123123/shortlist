"""The real personal-model routes, synthetic users and a wholly in-memory provider."""

import json
import secrets

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

import coaching
from mac_keychain import KeychainError
from main import create_app
from storage import CoachLog, User

PERSONAL = "/api/v1/coaching/personal"
AUTH = "/api/v1/auth"
PRIMARY = dict(email="student@example.com", password=secrets.token_hex(14))
SECOND = dict(email="another@example.com", password=secrets.token_hex(14))
KEY = "fixture-" + secrets.token_hex(18)
ACCESS = dict(service="OpenAI", model="sample-model", api_key=KEY)
TEXT = " 仅发送这段内容。\nA preview with leading whitespace.  "
PRIVATE = "unsubmitted-" + secrets.token_hex(10)
REAL_CLIENT_CLASS = httpx.Client


class Keychain:
    def __init__(self):
        self.items = {}
        self.locked = False
        self.available = True
        self.reads = 0

    def factory(self, service):
        assert service == "Shortlist Model"
        return self if self.available else None

    def check(self, account):
        assert len(account) == 64 and KEY not in account
        if self.locked:
            raise KeychainError(KEY)

    def save(self, account, data):
        self.check(account)
        self.items[account] = data

    def get(self, account):
        self.reads += 1
        self.check(account)
        return self.items.get(account)

    def delete(self, account):
        self.check(account)
        self.items.pop(account, None)


class Provider:
    def __init__(self):
        self.requests = []
        self.reply = httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": "Synthetic advice " + KEY}}],
                "usage": {"total_tokens": 32},
            },
        )

    def client(self, **kw):
        assert kw["trust_env"] is False and kw["follow_redirects"] is False
        assert kw["timeout"].connect <= 5 and kw["timeout"].read <= 40
        return REAL_CLIENT_CLASS(transport=httpx.MockTransport(self.respond), **kw)

    def respond(self, request):
        self.requests.append(request)
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply


def register(client, creds):
    response = client.post(
        AUTH + "/register",
        json={**creds, "name": PRIVATE, "invite_code": client.app.state.invite_code},
    )
    assert response.status_code == 200
    return response.json()["id"]


@pytest.fixture
def client(monkeypatch):
    def forbidden(*args, **kwargs):
        pytest.fail("Real provider transport forbidden")

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", forbidden)
    app = create_app("sqlite://")
    app.state.standalone = True
    app.state.invite_code = secrets.token_hex(20)
    app.state.secure_cookie = False
    with TestClient(app) as client:
        client.keys = Keychain()
        client.provider = Provider()
        monkeypatch.setattr(coaching, "system_keychain", client.keys.factory)
        monkeypatch.setattr(coaching.httpx, "Client", client.provider.client)
        client.uid = register(client, PRIMARY)
        yield client


def configure(client, **updates):
    response = client.put(PERSONAL, json={**ACCESS, **updates})
    assert response.status_code == 200
    assert KEY not in response.text
    assert response.json()["configured"] and response.headers["cache-control"] == "no-store"
    return response.json()["configuration"]


def ask(client, configuration, **updates):
    body = dict(configuration=configuration, purpose="writer", text=TEXT, consent=True)
    return client.post(PERSONAL + "/ask", json={**body, **updates})


def test_standalone_and_signed_in_only(client):
    client.app.state.standalone = False
    assert client.get(PERSONAL).status_code == 404
    assert client.put(PERSONAL, json=ACCESS).status_code == 404
    assert client.post(PERSONAL + "/unlock").status_code == 404
    assert client.delete(PERSONAL).status_code == 404
    assert ask(client, "unknown").status_code == 404
    client.app.state.standalone = True
    assert client.put(PERSONAL, json=ACCESS, headers={"x-shortlist-user": "-1"}).status_code == 401
    assert (
        client.put(PERSONAL, json=ACCESS, headers={"Origin": "https://evil.invalid"}).status_code
        == 403
    )
    client.post(AUTH + "/logout").raise_for_status()
    assert client.get(PERSONAL).status_code == 401
    assert client.put(PERSONAL, json=ACCESS).status_code == 401
    assert ask(client, "unknown").status_code == 401
    assert not client.provider.requests and not client.keys.items


def test_every_request_requires_consent_and_current_configuration(client):
    assert ask(client, "unknown").status_code == 409
    token = configure(client)
    assert (
        client.post(
            PERSONAL + "/ask", json=dict(configuration=token, purpose="writer", text=TEXT)
        ).status_code
        == 403
    )
    assert ask(client, token, consent=False).status_code == 403
    assert ask(client, token, consent=1).status_code == 422
    assert ask(client, token, consent="true").status_code == 422
    assert ask(client, token, text="   ").status_code == 403
    assert ask(client, token, text="x" * 20001).status_code == 422
    assert ask(client, token, service="DeepSeek").status_code == 422
    assert ask(client, token, messages=[]).status_code == 422
    assert ask(client, token, purpose="upload_all").status_code == 422
    current = configure(client, service="DeepSeek")
    assert current != token and ask(client, token).status_code == 409
    assert client.delete(PERSONAL).json()["configured"] is False
    assert ask(client, current).status_code == 409
    assert not client.provider.requests and not client.keys.items


def test_rejects_arbitrary_services_and_malformed_keys_without_echo(client):
    for changes in (
        dict(service="https://example.invalid"),
        dict(base_url="https://example.invalid"),
        dict(endpoint="http://localhost:7777"),
        dict(remember=1),
        dict(api_key=KEY + "\r\nX: header"),
        dict(api_key="tiny"),
        dict(model="model\nother"),
    ):
        response = client.put(PERSONAL, json={**ACCESS, **changes})
        assert response.status_code == 422 and KEY not in response.text
    assert not client.get(PERSONAL).json()["configured"]
    assert not client.provider.requests and not client.keys.items


@pytest.mark.parametrize(
    "service,url",
    [
        ("Nebius Token Factory", "https://api.tokenfactory.nebius.com/v1/chat/completions"),
        ("OpenAI", "https://api.openai.com/v1/chat/completions"),
        ("DeepSeek", "https://api.deepseek.com/chat/completions"),
        (
            "通义千问（中国内地）",
            "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
        ),
    ],
)
def test_only_reviewed_text_sent_to_selected_provider(client, service, url, caplog):
    with Session(client.app.state.engine) as db:
        db.get(User, client.uid).profile = {"records": PRIVATE}
        db.commit()
    config = configure(client, service=service)
    assert not client.provider.requests
    result = ask(client, config)
    assert result.status_code == 200 and result.json()["tokens"] == 32
    assert "Synthetic advice" in result.json()["answer"] and KEY not in result.text
    assert len(client.provider.requests) == 1
    request = client.provider.requests[0]
    assert request.method == "POST" and str(request.url) == url
    assert request.headers["Authorization"] == "Bearer " + KEY
    assert "cookie" not in request.headers and "x-shortlist-desktop" not in request.headers
    payload = json.loads(request.content)
    assert set(payload) == {"model", "stream", "messages", "max_tokens"}
    assert payload["model"] == ACCESS["model"] and payload["stream"] is False
    system, user = payload["messages"]
    assert system["role"] == "system" and user == {"role": "user", "content": TEXT}
    for private in (config, PRIVATE, KEY, PRIMARY["email"], client.app.state.invite_code):
        assert private.encode() not in request.content
    with Session(client.app.state.engine) as db:
        log = db.scalars(select(CoachLog)).one()
        assert log.user_id == client.uid and log.provider == "personal" and not log.trial
        assert log.assistant == "writer" and log.skill_id == "personal"
        assert all(
            value not in repr(vars(log)) for value in (PRIVATE, TEXT, KEY, "Synthetic advice")
        )
    assert KEY not in caplog.text and KEY not in client.get(PERSONAL).text


def test_session_key_unusable_after_logout_or_user_switch(client):
    config = configure(client)
    assert not client.keys.items
    client.post(AUTH + "/logout").raise_for_status()
    client.post(AUTH + "/login", json=PRIMARY).raise_for_status()
    assert not client.get(PERSONAL).json()["configured"]
    assert ask(client, config).status_code == 409
    config = configure(client)
    register(client, SECOND)
    assert not client.get(PERSONAL).json()["configured"]
    assert ask(client, config).status_code == 409
    assert client.post(PERSONAL + "/unlock").status_code == 404
    assert not client.provider.requests


def test_remember_needs_explicit_unlock_and_binds_workspace_and_user(client):
    config = configure(client, remember=True)
    assert len(client.keys.items) == 1
    register(client, SECOND)
    assert client.post(PERSONAL + "/unlock").status_code == 404
    assert not client.delete(PERSONAL).json()["configured"]
    assert len(client.keys.items) == 1
    client.post(AUTH + "/login", json=PRIMARY).raise_for_status()
    client.app.state.personal_models.clear()
    before = client.keys.reads
    assert not client.get(PERSONAL).json()["configured"]
    assert client.keys.reads == before
    assert ask(client, config).status_code == 409
    workspace = client.app.state.invite_code
    client.app.state.invite_code = secrets.token_hex(20)
    assert client.post(PERSONAL + "/unlock").status_code == 404
    client.app.state.invite_code = workspace
    response = client.post(PERSONAL + "/unlock")
    assert response.status_code == 200 and KEY not in response.text
    current = response.json()["configuration"]
    assert response.json()["remembered"] and current != config
    assert ask(client, config).status_code == 409
    assert not client.provider.requests
    assert not client.delete(PERSONAL).json()["configured"]
    assert not client.keys.items and ask(client, current).status_code == 409


def test_keychain_unavailable_denied_or_corrupt(client):
    client.keys.available = False
    assert not client.get(PERSONAL).json()["can_remember"]
    assert client.put(PERSONAL, json={**ACCESS, "remember": True}).status_code == 409
    assert configure(client)
    client.keys.available = True
    client.keys.locked = True
    response = client.put(PERSONAL, json={**ACCESS, "remember": True})
    assert response.status_code == 409 and KEY not in response.text
    client.keys.locked = False
    configure(client, remember=True)
    account = next(iter(client.keys.items))
    client.app.state.personal_models.clear()
    client.keys.items[account] = KEY.encode()
    response = client.post(PERSONAL + "/unlock")
    assert response.status_code == 409 and KEY not in response.text
    client.keys.items[account] = json.dumps({**ACCESS, "service": "https://evil.invalid"}).encode()
    assert client.post(PERSONAL + "/unlock").status_code == 422
    assert not client.get(PERSONAL).json()["configured"]
    assert not client.provider.requests


def test_provider_failures_never_retry_redirect_or_echo(client, caplog):
    token = configure(client)
    failures = [
        httpx.Response(301, headers={"Location": "https://evil.invalid"}, text=KEY),
        httpx.Response(401, text=KEY),
        httpx.Response(403, text=KEY),
        httpx.Response(429, text=KEY),
        httpx.Response(500, text=KEY),
        httpx.Response(200, text=KEY),
        httpx.Response(200, json={"choices": []}),
        httpx.Response(200, json={"choices": [{"message": {"content": "  "}}]}),
        httpx.Response(200, json={"choices": [{"message": {"content": "x" * 524289}}]}),
        httpx.ReadTimeout(KEY),
    ]
    for n, reply in enumerate(failures, 1):
        client.provider.reply = reply
        response = ask(client, token)
        assert response.status_code == 502 and KEY not in response.text
        assert len(client.provider.requests) == n
    assert KEY not in caplog.text


def test_preset_is_pinned_to_account_host_and_model(client, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    state = client.app.state
    with Session(state.engine) as db:
        user = db.get(User, client.uid)
        account = coaching.digest(
            f"{state.invite_code}/{user.id}/{user.created_at.isoformat()}/{user.email}"
        )
    folder = tmp_path / "ModelProfiles"
    folder.mkdir()
    path = folder / (account + ".json")
    row = dict(service="gateway.example.com", models=["model-1"])
    path.write_text(json.dumps([dict(slot=1, **row)]))
    client.keys.save(
        coaching.digest(account + "/slot/1"), json.dumps(dict(api_key=KEY, **row)).encode()
    )
    assert len(client.get(PERSONAL).json()["slots"]) == 1
    assert client.keys.reads == 0

    def activate():
        return client.post(PERSONAL + "/select", json={"slot": 1, "model": "model-1"})

    assert (
        client.post(PERSONAL + "/select", json={"slot": 1, "model": "invalid"}).status_code == 404
    )
    assert client.keys.reads == 0
    response = activate()
    assert response.status_code == 200 and KEY not in response.text
    assert response.json()["active_slot"] == 1 and not client.provider.requests
    token = response.json()["configuration"]
    assert ask(client, token).status_code == 200
    assert (
        str(client.provider.requests[-1].url) == "https://gateway.example.com/v1/chat/completions"
    )
    assert client.post(PERSONAL + "/disconnect").status_code == 200
    assert ask(client, token).status_code == 409
    path.write_text(json.dumps([dict(row, slot=1, service="untrusted.example.com")]))
    assert activate().status_code == 409
    assert len(client.provider.requests) == 1
