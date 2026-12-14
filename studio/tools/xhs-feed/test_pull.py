"""Offline tests using synthetic provider responses only."""

import io
import json
import os
import socket
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from email.message import Message
from pathlib import Path
from unittest.mock import patch

import pull

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
ROW = {
    "slug": "hkust-msba",
    "intake": 2027,
    "kind": "offer",
    "month": "2024-03",
    "url": "https://www.xiaohongshu.com/explore/Sample",
}
URL = "https://provider.example/approved.json"
TOKEN = "synthetic-private-token"


def body(*notes):
    return json.dumps({"notes": list(notes)}).encode()


class FeedTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.file = Path(temp.name).resolve() / pull.FILE
        self.env = {
            "SHORTLIST_XHS_FEED_URL": URL,
            "SHORTLIST_XHS_FEED_FILE": str(self.file),
            "SHORTLIST_XHS_FEED_TOKEN": TOKEN,
        }
        self.enterContext(patch.dict(os.environ, self.env, clear=True))
        self.enterContext(patch.object(sys, "argv", ["pull.py"]))
        self.enterContext(patch.object(pull.signal, "signal"))
        self.enterContext(patch.object(pull.signal, "alarm"))
        self.conn = self.enterContext(patch.object(pull, "PinnedHTTPS")).return_value
        self.response = self.conn.getresponse.return_value.__enter__.return_value
        self.response.status = 200
        self.response.headers = Message()
        self.response.headers["Content-Type"] = "application/json"
        self.response.read.return_value = body(ROW, ROW)
        self.enterContext(
            patch.object(socket, "getaddrinfo", side_effect=AssertionError("No DNS in tests"))
        )

    def test_publish_and_deduplicate(self):
        self.assertEqual(pull.main(), 0)
        self.assertEqual(json.loads(self.file.read_text()), {"notes": [ROW]})
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o600)
        self.assertEqual(
            self.conn.request.call_args.kwargs["headers"]["Authorization"], "Bearer " + TOKEN
        )
        self.assertNotIn(TOKEN, self.file.read_text())

    def test_validation(self):
        for change in (
            {"month": "2090-01"},
            {"month": "2024-00"},
            {"slug": "no-such-program"},
            {"kind": "other"},
            {"author": "unauthorized"},
            {"intake": True},
            {"url": ROW["url"] + "?token=x"},
            {"url": "https://xhslink.com/a/secret"},
        ):
            with self.assertRaises(ValueError):
                pull.validate(body({**ROW, **change}))
        for raw in [
            body(),
            body(*[ROW] * 51),
            body(ROW, {**ROW, "month": "2024-01"}),
            b'{"notes":[],"notes":[]}',
        ]:
            with self.assertRaises(ValueError):
                pull.validate(raw)

    def test_no_insecure_sources_or_user_overrides(self):
        for url in [
            "http://provider.example/feed",
            URL + "?token=bad",
            "https://localhost/a",
            "https://user@provider.example/a",
            "https://www.xiaohongshu.com/x",
            "https://xhslink.com/a",
            "https://10.0.0.1/a",
            "https://provider.example:444/a",
        ]:
            with (
                patch.dict(os.environ, {"SHORTLIST_XHS_FEED_URL": url}),
                self.assertRaises(ValueError),
            ):
                pull.settings()
        with patch.object(sys, "argv", ["pull.py", URL]):
            self.assertEqual(pull.main(), 2)
        self.conn.request.assert_not_called()

    def test_public_addresses_only(self):
        public = (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("8.8.8.8", 443))
        for ip in (
            "127.0.0.1",
            "10.0.0.5",
            "169.254.169.254",
            "168.63.129.16",
            "::1",
            "::ffff:127.0.0.1",
            "fc00::1",
            "ff02::1",
        ):
            private = (
                socket.AF_INET6 if ":" in ip else socket.AF_INET,
                socket.SOCK_STREAM,
                6,
                "",
                (ip, 443),
            )
            with (
                patch.object(socket, "getaddrinfo", return_value=[public, private]),
                self.assertRaises(ValueError),
            ):
                pull.resolve("provider.example")

    def test_failed_fetch_and_replace_preserve_old_bytes(self):
        original = body({**ROW, "month": "2024-01"})
        self.file.write_bytes(original)
        log = io.StringIO()
        with redirect_stderr(log):
            for status, payload in [
                (302, body(ROW)),
                (200, b"malformed"),
                (200, b"x" * (pull.LIMIT + 1)),
                (200, body()),
            ]:
                self.response.status = status
                self.response.read.return_value = payload
                self.assertEqual(pull.main(), 1)
                self.assertEqual(self.file.read_bytes(), original)
            self.response.read.return_value = body(ROW)
            with patch.object(os, "replace", side_effect=OSError(TOKEN)):
                self.assertEqual(pull.main(), 1)
        self.assertNotIn(TOKEN, log.getvalue())
        self.assertEqual(self.file.read_bytes(), original)
        self.assertEqual(list(self.file.parent.iterdir()), [self.file])

    def test_poll_and_unauthenticated_source(self):
        with (
            patch.dict(os.environ, {"SHORTLIST_XHS_POLL_SECONDS": "1"}),
            self.assertRaises(ValueError),
        ):
            pull.settings()
        with (
            patch.dict(
                os.environ, {"SHORTLIST_XHS_POLL_SECONDS": "300", "SHORTLIST_XHS_FEED_TOKEN": ""}
            ),
            patch.object(pull.time, "sleep", side_effect=KeyboardInterrupt) as wait,
            self.assertRaises(KeyboardInterrupt),
        ):
            pull.main()
        wait.assert_called_once_with(300)
        self.assertNotIn("Authorization", self.conn.request.call_args.kwargs["headers"])

    def test_reject_wrong_content_type_encoding_and_size(self):
        for name, value in [
            ("Content-Type", "text/html"),
            ("Content-Encoding", "gzip"),
            ("Content-Length", str(pull.LIMIT + 1)),
        ]:
            headers = Message()
            headers["Content-Type"] = value if name == "Content-Type" else "application/json"
            if name != "Content-Type":
                headers[name] = value
            self.response.headers = headers
            with self.assertRaises(ValueError):
                pull.fetch("provider.example", "/approved.json", TOKEN)
        self.response.read.assert_not_called()

    def test_unrelated_files_and_links_untouched(self):
        self.file.write_bytes(b'{"private":true}')
        self.assertEqual(pull.main(), 1)
        other = self.file.with_name("other.json")
        self.file.rename(other)
        self.file.symlink_to(other)
        self.assertEqual(pull.main(), 1)
        self.assertEqual(other.read_bytes(), b'{"private":true}')
        self.conn.request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
