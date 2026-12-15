"""Synthetic IMAP and in-memory ASGI only. No real mailbox or credentials."""

import contextlib
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
import secrets
import ssl

from fastapi.testclient import TestClient
import pytest

import mail_sync
from main import create_app


class FakeMailbox:
    capabilities = ("IMAP4REV1", "ID")

    def __init__(self):
        self.events = []
        self.samples = {}
        for uid, sender, age in [
            (10, "admissions@grad.example.edu", 1),
            (9, "admissions@example.edu.invalid", 1),
            (8, "admissions@example.edu", 10),
            (7, "admissions@example.edu", 1),
        ]:
            headers = f"From: {sender}\r\n".encode()
            raw = headers + b"Subject: Interview invitation\r\n\r\nPlease reply by January 15, 2027."
            stamp = datetime.now(timezone.utc) - timedelta(days=age)
            self.samples[uid] = (headers, raw, stamp.strftime("%d-%b-%Y %H:%M:%S %z"))

    def login(self, account, code):
        self.events.append("login")
        return "OK", [b"OK"]

    def xatom(self, name, value):
        assert name == "ID"
        return "OK", []

    def select(self, folder, readonly=False):
        assert folder == "INBOX" and readonly
        self.events.append("readonly")
        return "OK", [b"4"]

    def uid(self, command, *args):
        assert command in ("SEARCH", "FETCH") and "readonly" in self.events
        if command == "SEARCH":
            assert args[1] == "SINCE" and args[3:] == ("FROM", '"example.edu"')
            return "OK", [b"7 8 9 10"]
        uid, query = args
        assert "BODY.PEEK[" in query
        head, raw, stamp = self.samples[int(uid)]
        meta = f'1 (UID {uid} INTERNALDATE "{stamp}" RFC822.SIZE {len(raw)}'.encode()
        if "HEADER.FIELDS" in query:
            self.events.append("header")
            return "OK", [(meta, head + b"\r\n"), b")"]
        self.events.append("body")
        assert int(uid) in (10, 7) and f"<0.{len(raw)}>" in query
        return "OK", [(meta, raw), b")"]

    def logout(self):
        self.events.append("logout")


@pytest.fixture
def mailbox(monkeypatch):
    fake = FakeMailbox()

    def factory(host, port, ssl_context, timeout):
        assert (host, port) in [("imap.163.com", 993), ("imap.qq.com", 993)]
        assert ssl_context.verify_mode == ssl.CERT_REQUIRED and ssl_context.check_hostname
        assert timeout == 15
        return fake

    monkeypatch.setattr(mail_sync.imaplib, "IMAP4_SSL", factory)
    monkeypatch.setattr(mail_sync, "local_client", lambda: pytest.fail("Unexpected application request"))
    return fake


@pytest.mark.parametrize("extra", [["--preview"], []])
def test_preview_or_cancel_never_downloads_body(mailbox, extra, capsys):
    args = mail_sync.arguments(
        ["--provider", "qq", "--sender-domain", "example.edu", "--limit", "3", *extra]
    )
    prompts = iter(["test@qq.com", ""])
    auth = secrets.token_hex(12)
    mail_sync.sync(args, lambda _: next(prompts), lambda _: auth)
    assert mailbox.events == ["login", "readonly", "header", "header", "header", "logout"]
    output = capsys.readouterr().out
    assert "可导入 1 封" in output
    assert auth not in output and "test@qq.com" not in output


def test_approved_sync_and_repeat_import(mailbox, monkeypatch, capsys):
    app = create_app("sqlite://")
    app.state.invite_code = secrets.token_hex(10)
    app.state.secure_cookie = False
    creds = dict(email="fixture@example.com", password=secrets.token_hex(10))
    auth = secrets.token_hex(12)
    with TestClient(app, base_url=mail_sync.APP_URL) as client:
        client.post(
            "auth/register", json={**creds, "invite_code": app.state.invite_code}
        ).raise_for_status()
        client.post("auth/logout")
        monkeypatch.setattr(mail_sync, "local_client", lambda: contextlib.nullcontext(client))
        args = mail_sync.arguments(
            ["--provider", "163", "--sender-domain", "example.edu", "--limit", "3"]
        )
        for _ in range(2):
            prompts = iter(["fixture@163.com", "IMPORT", creds["email"]])
            secrets_in = iter([auth, creds["password"]])
            mail_sync.sync(args, lambda _: next(prompts), lambda _: next(secrets_in))
            assert client.get("auth/me").status_code == 401
        client.post("auth/login", json=creds)
        records = client.get("inbox").json()
        assert len(records) == 1 and records[0]["category"] == "interview"
        assert mailbox.events.count("body") == 2
    output = capsys.readouterr().out
    assert "重复 1 封" in output and "新增 1 封" in output
    assert auth not in output and creds["password"] not in output and "Interview" not in output


def test_sync_rejects_unsafe_inputs_and_wrong_domain(mailbox):
    for extra in (
        ["--days", "31"],
        ["--limit", "21"],
        ["--sender-domain", "*"],
        ["--sender-domain", "foo.org\nbar"],
    ):
        with pytest.raises(SystemExit):
            mail_sync.arguments(["--provider", "163", "--sender-domain", "example.edu", *extra])
    args = mail_sync.arguments(["--provider", "qq", "--sender-domain", "example.edu"])
    with pytest.raises(mail_sync.SyncError):
        mail_sync.sync(
            args, lambda _: "someone@example.com", lambda _: pytest.fail("Unexpected password prompt")
        )
    assert mailbox.events == []
    assert not mail_sync.allowed_sender(
        b"From: 'example.edu' <attacker@fake.example.org>\r\n", ["example.edu"]
    )


def test_local_client_is_fixed_to_loopback():
    with mail_sync.local_client() as client:
        assert str(client.base_url) == "http://127.0.0.1:18379/api/v1/"
        assert not client.follow_redirects and not client.trust_env
