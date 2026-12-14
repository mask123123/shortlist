"""Synthetic Mac standalone mailbox. No network, system keychain, disk database, or real logins."""

import ctypes as c
from datetime import datetime, timedelta, timezone
from email.header import Header
from email.utils import format_datetime
import imaplib
import secrets
import ssl

import pytest
from fastapi.testclient import TestClient

import accounts
import local_mailbox
import mac_keychain
import mac_mail
import mail_sync
from main import create_app

ROOT = "/api/v1"
MAIL = ROOT + "/mailbox"
USER = dict(email="fixture@example.com", password=secrets.token_hex(10))
CODE = secrets.token_hex(14)
EMAIL = "applicant@163.com"
AUTH = dict(email=EMAIL, authorization_code=CODE)


class Keychain:
    def __init__(self):
        self.items = {}
        self.locked = False

    def get(self, account):
        if self.locked:
            raise mac_keychain.KeychainError()
        return self.items.get(account)

    def save(self, account, data):
        assert len(account) == 64 and EMAIL.encode() not in account.encode()
        self.items[account] = data

    def delete(self, account):
        if self.locked:
            raise mac_keychain.KeychainError()
        self.items.pop(account, None)


class FakeIMAP:
    capabilities = ("IMAP4REV1", "ID")

    def __init__(self):
        self.mail = {}
        self.bodies = []
        self.headers = []
        self.opened = self.closed = 0
        self.validity = b"41"
        self.login_error = None
        self.add(1, "Offer of admission", body="Please reply by January 15, 2027.")
        self.add(2, "Interview invitation", sender="grad@pg.ntu.edu.sg")
        self.add(3, "Unrelated", sender="foo@hku.hk.evil.invalid")
        self.add(4, "Outside range", age=91)
        self.add(5, "A verification code 123456")
        self.add(6, "登入驗證碼 326888")
        self.add(7, "A regular message", body="Your one-time password is 459100")
        self.add(8, "Link to sign in")
        self.add(9, "Another notice", sender="admin@fakehku.hk")
        self.add(10, "Future", age=-1)
        self.add(11, "Your interview", sender="admin@hku.hk\r\nFrom: other@hku.hk")

    def add(self, uid, subject, sender="admissions@hku.hk", age=1, body="Support", message_id=None):
        stamp = datetime.now(timezone.utc) - timedelta(days=age)
        subject = Header(subject, "utf-8").encode()
        head = f"From: {sender}\r\nSubject: {subject}\r\nMessage-ID: <{message_id or uid}@hku.hk>\r\n".encode()
        raw = head + f"Date: {format_datetime(stamp)}\r\n\r\n{body}".encode()
        self.mail[uid] = (head + b"\r\n", raw, stamp.strftime("%d-%b-%Y %H:%M:%S %z"))

    def connect(self, host, port, ssl_context, timeout):
        assert host in ("imap.163.com", "imap.qq.com") and port == 993
        assert ssl_context.verify_mode == ssl.CERT_REQUIRED and ssl_context.check_hostname
        assert timeout <= 10
        self.host = host
        self.opened += 1
        self.readonly = False
        return self

    def login(self, account, code):
        assert self.host == "imap." + account.split("@")[1]
        assert code == CODE
        if self.login_error:
            raise self.login_error(f"unexpected provider message: {code}")
        return "OK", []

    def xatom(self, key, data):
        assert key == "ID" and "Shortlist" in data

    def select(self, folder, readonly):
        assert folder == "INBOX" and readonly is True
        self.readonly = True
        return "OK", []

    def response(self, key):
        assert self.readonly and key == "UIDVALIDITY"
        return key, [self.validity]

    def uid(self, command, *args):
        assert self.readonly
        if command == "SEARCH":
            assert args[1] == "SINCE" and args[3] == "FROM" and args[4].strip('"') in mac_mail.DOMAINS
            return "OK", [" ".join(map(str, self.mail)).encode()]
        assert command == "FETCH"
        uid, query = args
        assert "BODY.PEEK[" in query
        uid = int(uid)
        headers, raw, stamp = self.mail[uid]
        meta = f'1 (UID {uid} INTERNALDATE "{stamp}" RFC822.SIZE {len(raw)}'.encode()
        if "HEADER.FIELDS" in query:
            assert "FROM SUBJECT MESSAGE-ID" in query and "<0.16384>" in query
            self.headers.append(uid)
            return "OK", [(meta, headers)]
        self.bodies.append(uid)
        return "OK", [(meta, raw)]

    def logout(self):
        self.closed += 1


@pytest.fixture
def client(monkeypatch):
    imap = FakeIMAP()
    monkeypatch.setattr(mac_mail, "Reader", imap.connect)
    app = create_app("sqlite://")
    app.state.invite_code = secrets.token_hex(20)
    app.state.secure_cookie = False
    app.state.standalone = True
    app.state.mailbox = local_mailbox.LocalMailbox("synthetic", Keychain())
    with TestClient(app) as client:
        client.mail = imap
        client.service = app.state.mailbox
        register(client, USER)
        yield client
    assert imap.opened == imap.closed
    assert not client.service.active


def register(client, user):
    result = client.post(ROOT + "/auth/register", json={**user, "invite_code": client.app.state.invite_code})
    result.raise_for_status()
    return result.json()["id"]


def connect(client, **override):
    result = client.post(MAIL + "/connect", json={**AUTH, **override})
    assert CODE not in result.text and result.status_code == 200
    assert result.json()["connected"] and result.headers["cache-control"] == "no-store"
    return result.json()


def preview(client):
    result = client.post(MAIL + "/preview", json={})
    assert result.status_code == 200 and CODE not in result.text
    return {row["subject"]: row["id"] for row in result.json()["messages"]}


def select(client, *ids):
    return client.post(MAIL + "/import", json={"ids": ids})


def test_desktop_only_and_logged_in(client):
    client.app.state.standalone = False
    assert client.get(MAIL).json()["available"] is False
    assert client.post(MAIL + "/connect", json=AUTH).status_code == 403
    assert client.delete(MAIL).status_code == 403
    client.app.state.standalone = True
    assert client.get(MAIL, headers={"x-shortlist-user": "999999"}).status_code == 401
    assert client.post(MAIL + "/connect", json=AUTH, headers={"Origin": "https://evil.invalid"}).status_code == 403
    client.post(ROOT + "/auth/logout").raise_for_status()
    assert client.get(MAIL).status_code == 401
    assert client.post(MAIL + "/connect", json=AUTH).status_code == 401
    assert client.mail.opened == 0


def test_preview_and_selected_only(client):
    assert not connect(client)["remembered"] and not client.service.keys.items
    assert client.mail.bodies == client.mail.headers == []
    ids = preview(client)
    assert set(ids) == {"Offer of admission", "Interview invitation", "A regular message"}
    assert client.mail.bodies == []
    assert client.get(ROOT + "/inbox").json() == []
    selected = ids["Offer of admission"]
    assert select(client, selected).json() == dict(imported=1, duplicates=0, failed=0)
    assert client.mail.bodies == [1]
    assert select(client, selected).json() == dict(imported=0, duplicates=1, failed=0)
    client.mail.add(12, "Renamed", message_id=1)
    ids = preview(client)
    assert select(client, ids["Renamed"], ids["A regular message"]).json() == dict(imported=0, duplicates=1, failed=1)
    messages = client.get(ROOT + "/inbox").json()
    assert len(messages) == 1 and messages[0]["category"] == "offer"
    assert messages[0]["status"] == "new" and messages[0]["task_id"] is None
    assert client.delete(MAIL).json()["connected"] is False
    assert client.post(MAIL + "/preview", json={}).status_code == 409
    assert client.get(ROOT + "/inbox").json() == messages


def test_memory_only_is_destroyed_on_logout_or_switch(client):
    connect(client)
    assert client.service.active
    client.post(ROOT + "/auth/logout").raise_for_status()
    assert not client.service.active
    client.post(ROOT + "/auth/login", json=USER).raise_for_status()
    assert not client.get(MAIL).json()["connected"]
    connect(client)
    register(client, dict(email="another@example.com", password=secrets.token_hex(10)))
    assert not client.service.active and not client.get(MAIL).json()["connected"]


def test_keychain_bound_to_owner_and_workspace_preview_bound_to_session(client):
    assert connect(client, remember=True, email="fixture@QQ.COM")["remembered"]
    assert len(client.service.keys.items) == 1
    old = preview(client)["Interview invitation"]
    register(client, dict(email="different@example.com", password=secrets.token_hex(10)))
    assert client.get(MAIL).json()["email"] is None
    assert select(client, old).status_code == 409
    assert not client.delete(MAIL).json()["connected"]
    client.post(ROOT + "/auth/login", json=USER).raise_for_status()
    client.service.workspace = "other"
    assert not client.get(MAIL).json()["connected"]
    client.service.clear()
    client.service.workspace = "synthetic"
    assert client.get(MAIL).json()["email"] == "fixture@qq.com"
    assert select(client, old).status_code == 409 and not client.mail.bodies
    assert client.post(MAIL + "/connect", json=AUTH).status_code == 409
    assert not client.delete(MAIL).json()["connected"]
    assert not client.service.keys.items


def test_keychain_unavailable_and_denied(client):
    client.service.keys.locked = True
    assert client.get(MAIL).status_code == 503
    assert client.delete(MAIL).status_code == 503
    client.service.keys = None
    assert not client.get(MAIL).json()["can_remember"]
    assert client.post(MAIL + "/connect", json={**AUTH, "remember": True}).status_code == 503
    assert not client.service.active[next(iter(client.service.active))].temporary
    assert connect(client)["connected"]


def test_stale_forged_and_repeated_ids(client):
    connect(client)
    ids = preview(client)
    valid = ids["Offer of admission"]
    assert select(client, valid, valid).status_code == 422
    assert select(client, "X" * 32).status_code == 409
    assert select(client, "1").status_code == 422
    assert select(client).status_code == 422
    assert select(client, *["X" * 32] * 31).status_code == 422
    fresh = preview(client)["Offer of admission"]
    assert select(client, valid).status_code == 409
    client.mail.validity = b"42"
    assert select(client, fresh).status_code == 409
    fresh = preview(client)["Offer of admission"]
    next(iter(client.service.active.values())).until = 0
    assert select(client, fresh).status_code == 409
    assert client.mail.bodies == []


def test_changed_body_sender_or_subject_rejected(client):
    connect(client)
    ids = preview(client)
    client.mail.add(1, "Other of admission", body="Please reply by January 15, 2027.")
    client.mail.add(2, "Interview invitation", sender="grad@pg.ntu.edu.uk")
    result = select(client, ids["Offer of admission"], ids["Interview invitation"])
    assert result.json() == dict(imported=0, duplicates=0, failed=2)
    assert not client.get(ROOT + "/inbox").json()


def test_limits_and_busy(client, monkeypatch):
    for uid in range(20, 75):
        client.mail.add(uid, f"Interview {uid}")
    connect(client)
    with client.service.operation:
        assert client.post(MAIL + "/preview", json={}).status_code == 429
    ids = preview(client)
    assert len(ids) == len(client.mail.headers) == 30
    monkeypatch.setattr(mac_mail, "MAX_DOWNLOAD", len(client.mail.mail[74][1]))
    assert select(client, *ids.values()).json() == dict(imported=1, duplicates=0, failed=29)
    assert client.mail.bodies == [74]


def test_invalid_parameters_and_secrets_never_echoed(client, caplog, capsys):
    for body in ({"email": "a@163.com.attacker.invalid"}, {"email": "a@qQ.com\r\n"}, {"port": 999},
                 {"host": "example.com"}, {"authorization_code": CODE + "\n"}, {"remember": "true"}):
        result = client.post(MAIL + "/connect", json={**AUTH, **body})
        assert result.status_code == 422 and CODE not in result.text
    assert not client.mail.opened
    for exception, status in ((imaplib.IMAP4.error, 422), (RuntimeError, 502), (TimeoutError, 502)):
        client.mail.login_error = exception
        result = client.post(MAIL + "/connect", json={**AUTH, "remember": True})
        assert result.status_code == status and CODE not in result.text
    assert not client.service.keys.items
    assert CODE not in caplog.text + str(capsys.readouterr())
    assert CODE not in repr(local_mailbox.Connect(**AUTH))


def test_no_uidvalidity_no_connection(client):
    client.mail.validity = None
    result = client.post(MAIL + "/connect", json=AUTH)
    assert result.status_code == 502 and not client.get(MAIL).json()["connected"]


def test_oversized_literal_refused_without_allocation():
    reader = object.__new__(mac_mail.Reader)
    with pytest.raises(mail_sync.SyncError):
        reader.read(mac_mail.inbox.MAX_MAIL + 1)
    reader.allowance = 2
    with pytest.raises(mail_sync.SyncError):
        reader.read(3)


def test_keychain_native_reference_lifetime_with_fake_functions():
    keys = object.__new__(mac_keychain.MacKeychain)
    keys.service = b"Fake"
    data = c.create_string_buffer(b"synthetic")
    events = []

    def find(*args):
        length, content, ref = args[-3:]
        if ref is not None:
            ref._obj.value = 42
        else:
            length._obj.value = 9
            content._obj.value = c.addressof(data)
        return 0

    keys._find = find
    keys._free = lambda _, ptr: events.append("free")
    keys._release = lambda ptr: events.append("release")
    keys._modify = lambda *_: events.append("modify")
    keys._delete = lambda *_: events.append("delete")
    keys._add = lambda *_: events.append("add")
    assert keys.get("example") == b"synthetic"
    keys.save("example", b"hello")
    keys.delete("example")
    keys._find = lambda *_: mac_keychain.NOT_FOUND
    assert keys.get("example") is None
    keys.save("example", b"hello")
    keys.delete("example")
    assert events == ["free", "modify", "release", "delete", "release", "add"]
