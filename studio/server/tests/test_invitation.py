import secrets
from time import time
from accounts import COOKIE, signed_invite
from test_workspace import client, credentials


def test_private_invitation(client, monkeypatch):
    key = secrets.token_hex(32)
    monkeypatch.setenv("ALLOW_SHARED_INVITE", "false")
    monkeypatch.setenv("INVITE_SIGNING_KEY", key)
    user = credentials(client)

    def post(**kwargs):
        return client.post("auth/register", json={**user, **kwargs}).status_code

    assert post() == 403
    assert post(invite_code=signed_invite(key, user["email"], int(time()) - 1)) == 403
    token = signed_invite(key, user["email"], int(time()) + 3600)
    assert post(invite_code=token, email="other@example.com") == 403
    assert post(invite_code=token) == 200
    assert post(invite_code=token) == 409


def test_expire_old_sessions_and_tools(client):
    user = credentials(client)
    client.post("auth/register", json=user).raise_for_status()
    token = client.cookies[COOKIE]
    client.post("integrations", json={}).raise_for_status()
    replacement = secrets.token_hex(16)
    change = lambda pwd: client.post("auth/password", json={"current": pwd, "replacement": replacement})
    assert change("incorrect").status_code == 403
    assert change(user["password"]).status_code == 200
    assert client.cookies[COOKIE] != token
    assert client.get("auth/me", headers={"cookie": f"{COOKIE}={token}"}).status_code == 401
    assert client.get("integrations").json()["grants"][0]["state"] == "revoked"
    for pwd, status in [(user["password"], 401), (replacement, 200)]:
        assert (
            client.post("auth/login", json={"email": user["email"], "password": pwd}).status_code
            == status
        )


def test_success_refunds_only_its_own_reservation(client):
    from accounts import AuthLimiter
    import pytest
    from fastapi import HTTPException

    limit = AuthLimiter()
    for _ in range(14):
        limit.check("shared")
    for _ in range(20):
        limit.release(*limit.check("shared"))
    limit.check("shared")
    with pytest.raises(HTTPException) as err:
        limit.check("shared")
    assert err.value.status_code == 429
