"""Deployment-only reader for licensed admissions metadata, never a social-site client."""

import fcntl
import http.client
import ipaddress
import json
import os
import re
import secrets
import signal
import socket
import ssl
import stat
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

LIMIT = 256 * 1024
LOCAL = timezone(timedelta(hours=8))
FILE = "xhs-feed.json"
HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")
BLOCKED = (
    "localhost",
    "internal",
    "local",
    "home.arpa",
    "xiaohongshu.com",
    "xhslink.com",
    "xhscdn.com",
    "rednote.com",
    "xiaohongshu.cn",
)
KINDS = {"submitted", "interview", "offer", "rejected", "waitlist"}
FIELDS = {"slug", "month", "intake", "kind", "url"}
NOTE = re.compile(r"https://www\.xiaohongshu\.com/explore/[A-Za-z0-9_-]{2,128}")


def require(valid):
    if not valid:
        raise ValueError("Invalid feed or configuration")


def settings():
    raw = os.environ["SHORTLIST_XHS_FEED_URL"]
    require(re.fullmatch(r"https://[a-z0-9.-]+/[a-zA-Z0-9._/-]{1,1024}", raw))
    url = urlsplit(raw)
    host = url.netloc
    require(len(host) <= 253 and HOST.fullmatch(host))
    require(not any(host == name or host.endswith("." + name) for name in BLOCKED))
    require(not {"", ".", ".."}.intersection(url.path[1:].split("/")))
    token = os.getenv("SHORTLIST_XHS_FEED_TOKEN", "")
    require(not token or len(token) <= 4096 and re.fullmatch(r"[A-Za-z0-9._~+/-]+=*", token))
    target = Path(os.environ["SHORTLIST_XHS_FEED_FILE"])
    require(target.is_absolute() and target.name == FILE and ".." not in target.parts)
    interval = int(os.getenv("SHORTLIST_XHS_POLL_SECONDS", "0"))
    require(interval == 0 or 300 <= interval <= 86400)
    return host, url.path, token, target, interval


def resolve(host):
    # Check every answer, including mixed public/private DNS responses. Connect
    # to that exact socket address without resolving the hostname a second time.
    answers = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP)
    require(answers)
    for family, _, _, _, address in answers:
        require(family in (socket.AF_INET, socket.AF_INET6))
        ip = ipaddress.ip_address(address[0])
        require(ip.is_global and not ip.is_multicast and not ip.is_reserved)
        require(str(ip) != "168.63.129.16")
        if ip.version == 6:
            require(ip.ipv4_mapped is None and ip.sixtofour is None and ip.teredo is None)
            require(ip in ipaddress.ip_network("2000::/3"))
    return min(answers, key=lambda item: item[0] != socket.AF_INET)


class PinnedHTTPS(http.client.HTTPSConnection):
    def connect(self):
        family, kind, protocol, _, address = resolve(self.host)
        # Keep TLS verification, SNI and the Host header on the configured name.
        with socket.socket(family, kind, protocol) as raw:
            raw.settimeout(10)
            raw.connect(address)
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)


def fetch(host, path, token):
    headers = {"Accept": "application/json", "Accept-Encoding": "identity"}
    if token:
        headers["Authorization"] = "Bearer " + token
    conn = PinnedHTTPS(host, timeout=10, context=ssl.create_default_context())
    try:
        conn.request("GET", path, headers=headers)
        with conn.getresponse() as response:
            require(response.status == 200)
            require(response.headers.get_content_type() == "application/json")
            require(response.headers.get("Content-Encoding", "identity").lower() == "identity")
            lengths = response.headers.get_all("Content-Length", [])
            if lengths:
                require(len(lengths) == 1 and lengths[0].isdigit() and 0 < int(lengths[0]) <= LIMIT)
                require("Transfer-Encoding" not in response.headers)
            raw = response.read(LIMIT + 1)
            require(0 < len(raw) <= LIMIT and (not lengths or len(raw) == int(lengths[0])))
            return raw
    finally:
        conn.close()


def distinct_keys(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs))
    return result


def known_program(slug):
    # Use the offline catalogue shipped with this deployment.
    from server.catalog import get_program

    return get_program(slug) is not None


def validate(raw, *, previous=False):
    require(0 < len(raw) <= LIMIT)
    root = json.loads(raw.decode("utf-8"), object_pairs_hook=distinct_keys)
    require(isinstance(root, dict) and set(root) == {"notes"})
    notes = root["notes"]
    require(isinstance(notes, list) and len(notes) <= 50 and (notes or previous))
    latest = datetime.now(LOCAL).strftime("%Y-%m")
    unique = {}
    for row in notes:
        require(isinstance(row, dict) and set(row) == FIELDS)
        require(all(isinstance(row[k], str) for k in FIELDS - {"intake"}))
        require(type(row["intake"]) is int and 2024 <= row["intake"] <= 2050)
        require(row["kind"] in KINDS and NOTE.fullmatch(row["url"]))
        require(re.fullmatch(r"20[0-9]{2}-(?:0[1-9]|1[0-2])", row["month"]))
        require("2024-01" <= row["month"] <= latest)
        require(re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", row["slug"]))
        require(previous or known_program(row["slug"]))
        key = row["slug"], row["kind"], row["intake"], row["url"]
        require(unique.setdefault(key, row) == row)
    return list(unique.values())


def refresh(host, path, token, target):
    parent = target.parent
    require(parent.resolve(strict=True) == parent)
    flags = os.O_RDONLY | os.O_NOFOLLOW
    directory = os.open(parent, flags | os.O_DIRECTORY)
    try:
        info = os.fstat(directory)
        require(info.st_uid == os.geteuid() and not info.st_mode & 0o022)
        fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            old = os.open(FILE, flags | os.O_NONBLOCK, dir_fd=directory)
        except FileNotFoundError:
            pass
        else:
            with os.fdopen(old, "rb") as stream:
                info = os.fstat(stream.fileno())
                require(
                    stat.S_ISREG(info.st_mode)
                    and info.st_uid == os.geteuid()
                    and info.st_nlink == 1
                )
                validate(stream.read(LIMIT + 1), previous=True)

        notes = validate(fetch(host, path, token))
        encoded = (json.dumps({"notes": notes}, separators=(",", ":")) + "\n").encode()
        require(len(encoded) <= LIMIT)
        temporary = ".xhs-" + secrets.token_hex(12)
        fd = os.open(
            temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory
        )
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(encoded)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, FILE, src_dir_fd=directory, dst_dir_fd=directory)
        finally:
            try:
                os.unlink(temporary, dir_fd=directory)
            except FileNotFoundError:
                pass
        return len(notes)
    finally:
        os.close(directory)


def timeout(*_):
    raise TimeoutError


def main():
    if len(sys.argv) != 1:
        print("Use deployment environment variables only.", file=sys.stderr)
        return 2
    try:
        host, path, token, target, interval = settings()
    except (KeyError, ValueError):
        print("Invalid deployment settings.", file=sys.stderr)
        return 2
    signal.signal(signal.SIGALRM, timeout)
    while True:
        try:
            signal.alarm(45)
            count = refresh(host, path, token, target)
            print(f"Updated authorized feed with {count} notes.", flush=True)
            status = 0
        except Exception:  # noqa: BLE001 - never disclose provider exception data
            # Provider errors, paths and exception text can contain secrets.
            print("Feed refresh failed. Check the source, schema and destination.", file=sys.stderr)
            status = 1
        finally:
            signal.alarm(0)
        if not interval:
            return status
        time.sleep(interval)


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    raise SystemExit(main())
