"""One short-lived, TLS-only IMAP session per explicit Mac mailbox operation."""

import hashlib
import imaplib
import re
import socket
import ssl
import unicodedata
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email import policy
from email.parser import BytesHeaderParser
from threading import Timer
from time import monotonic

from fastapi import HTTPException

import inbox
import mail_sync
from catalog.verify import DOMAINS

DAYS = 90
LIMIT = 30
MAX_DOWNLOAD = 30 * 1024 * 1024
TIMEOUT = 30
PROVIDERS = {suffix: host for host, suffix in mail_sync.PROVIDERS.values()}
SENSITIVE = re.compile(
    r"验证码|驗證碼|校验码|校驗碼|动态码|動態碼|授权码|授權碼|安全码|安全碼|密[码碼]|"
    r"登入|登[录錄]|激活|啟用帳戶|身份驗證|身份验证|驗證郵箱|验证邮箱|郵箱驗證|邮箱验证|"
    r"\b(?:otp|2fa|mfa|passcode|password|one[\W_]*time|magic\s+link|"
    r"(?:sign|log)[\W_]*in|authentication|activate|activation|verify|verification|"
    r"(?:security|access|confirmation|validation|reset)[\W_]+(?:code|link|token)|"
    r"(?:code|token|auth|ticket)\s*=)\b",
    re.I,
)


def sensitive(text):
    normalized = unicodedata.normalize("NFKC", text)
    return bool(SENSITIVE.search(re.sub(r"[\u200b-\u200f\ufeff]", "", normalized)))


class Reader(imaplib.IMAP4_SSL):
    """Bound literal reads even if a server ignores FETCH's partial byte range."""

    allowance = MAX_DOWNLOAD

    def _log(self, line):
        # imaplib normally keeps a debug ring buffer including the raw LOGIN command.
        pass

    def _mesg(self, *args, **kwargs):
        pass

    def read(self, size):
        if not 0 <= size <= min(self.allowance, inbox.MAX_MAIL):
            raise mail_sync.SyncError()
        self.allowance -= size
        return super().read(size)


def _interrupt(mail):
    with suppress(OSError):
        mail.sock.shutdown(socket.SHUT_RDWR)


@contextmanager
def session(credentials):
    host = PROVIDERS[credentials.email.rsplit("@", 1)[1]]
    deadline = monotonic() + TIMEOUT
    mail = Reader(host, 993, ssl_context=ssl.create_default_context(), timeout=8)
    mail.debug = 0
    timer = Timer(max(0, deadline - monotonic()), _interrupt, args=(mail,))
    timer.daemon = True
    timer.start()
    try:
        try:
            mail_sync.checked(mail.login(credentials.email, credentials.authorization_code.get_secret_value()))
        except imaplib.IMAP4.abort:
            raise
        except (imaplib.IMAP4.error, mail_sync.SyncError):
            raise HTTPException(422, "邮箱授权失败，请确认已启用 IMAP 并填写客户端授权码") from None
        if "ID" in mail.capabilities:
            mail.xatom("ID", '("name" "Shortlist" "version" "1.0")')
        # readonly=True uses EXAMINE. No SELECT, STORE, EXPUNGE, CLOSE or SMTP.
        mail_sync.checked(mail.select("INBOX", readonly=True))
        _, values = mail.response("UIDVALIDITY")
        if not values or not re.fullmatch(rb"[1-9][0-9]{0,9}", values[0] or b""):
            raise mail_sync.SyncError()
        yield mail, values[0], deadline
    finally:
        with suppress(Exception):
            mail.logout()
        timer.cancel()


@dataclass(frozen=True)
class Candidate:
    uid: int
    size: int
    received: datetime
    fingerprint: bytes


def _header(raw):
    headers = BytesHeaderParser(policy=policy.default).parsebytes(raw[:65536])
    sender = headers["From"].addresses[0].addr_spec
    subject = inbox.clean(headers.get("subject", ""))
    if not subject or not sender or len(headers.get_all("subject", [])) != 1:
        raise ValueError()
    identity = "\n".join((sender, subject, str(headers.get("message-id", ""))))
    return sender[:512], subject[:512], hashlib.sha256(identity.encode()).digest()


def candidates(mail):
    now = datetime.now(timezone.utc)
    for uid, size, headers, received in mail_sync.candidate_headers(
        mail, DOMAINS, DAYS, LIMIT, now, fields="FROM SUBJECT MESSAGE-ID"
    ):
        try:
            sender, subject, fingerprint = _header(headers)
        except (ValueError, TypeError, IndexError, AttributeError, UnicodeError):
            continue
        if sensitive(subject) or sensitive(sender):
            continue
        candidate = Candidate(uid, size, received, fingerprint)
        yield candidate, dict(sender=sender, subject=subject, date=received.isoformat())


def read_selected(mail, candidate):
    now = datetime.now(timezone.utc)
    if not now - timedelta(days=DAYS) <= candidate.received <= now:
        return None
    _, raw = mail_sync.fetch(mail, candidate.uid, f"(UID BODY.PEEK[]<0.{candidate.size}>)")
    if len(raw) != candidate.size or not mail_sync.allowed_sender(raw[:65536], DOMAINS):
        return None
    try:
        if _header(raw)[2] == candidate.fingerprint:
            return inbox.parse_mail(raw, reject_sensitive=sensitive)
    except Exception:
        # Corrupt or sensitive messages are skipped without revealing their contents.
        pass
    return None
