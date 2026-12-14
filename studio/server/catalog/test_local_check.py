"""Every network transport is mocked; all report files live in an empty temporary directory."""

import fcntl
from collections import Counter
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from io import StringIO
import json
from pathlib import Path
import ssl
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.request import HTTPSHandler, OpenerDirector

from . import _catalog, _read, local_check as worker, release, verify


class Response:
    def __init__(self, text):
        self.text = text
        self.status = 200
        self.headers = self

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def read(self, limit):
        return self.text.encode()[:limit]

    def get_content_charset(self):
        return "utf-8"


class LocalChecks(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        self.dest = self.directory / "report.json"
        self.leads = {p["slug"]: p for p in _read("leads.json")}
        self.reviews = _read("reviewed.json")
        self.baseline = _read("baseline.json")
        self.initial = datetime(2026, 12, 15, tzinfo=timezone.utc)
        self.elapsed = 0
        self.calls = []
        self.pages = {}
        self.fail = set()
        for review in self.reviews.values():
            for fact in review["facts"]:
                self.pages.setdefault(fact["url"], "")
                self.pages[fact["url"]] += " " + fact["quote"].replace(" … ", " ")
        self.enterContext(patch.object(worker, "_now", self.now))
        self.enterContext(patch.object(worker, "monotonic", lambda: self.elapsed))
        self.enterContext(patch.object(verify, "monotonic", lambda: self.elapsed))
        self.enterContext(patch.object(verify, "sleep", self.advance))
        self.enterContext(
            patch.object(OpenerDirector, "open", side_effect=AssertionError("offline"))
        )
        self.enterContext(patch("socket.socket.connect", side_effect=AssertionError("offline")))

    def advance(self, seconds):
        self.elapsed += seconds

    def now(self):
        return self.initial + timedelta(seconds=self.elapsed)

    def fetch(self, url):
        self.calls.append(url)
        if url in self.fail:
            raise TimeoutError("private URL not for output")
        return url, "ok", self.pages.get(url, "new programme page")

    def run_check(self, slug):
        with patch.object(worker.Reader, "fetch", side_effect=self.fetch):
            return worker.run(slug, self.directory)

    def read(self):
        return json.loads(self.dest.read_text(encoding="utf-8"))

    def test_initial_run_preserves_other_programmes_and_persists_cooldown(self):
        slug = "hkust-msba"
        # A copy of the bundled release is not a previous manual check.
        self.dest.write_text(json.dumps(self.baseline), encoding="utf-8")
        result = self.run_check(slug)
        targets = {fact["url"] for fact in self.reviews[slug]["facts"]}
        self.assertEqual(self.calls, sorted(targets))
        self.assertEqual(
            result,
            dict(
                ok=True,
                slug=slug,
                status="matched",
                changed=[],
                checked_at=self.now().isoformat(),
                total=len(targets),
                failed=0,
                cached=False,
            ),
        )
        stored = self.read()
        self.assertEqual(stored["release"], release())
        self.assertEqual(len(stored["programs"]), 106)
        self.assertEqual(stored["counts"], self.baseline["counts"])
        for other, row in self.baseline["programs"].items():
            if other != slug:
                self.assertEqual(stored["programs"][other], row)
        self.assertNotIn("https://", self.dest.read_text())
        self.assertEqual(self.dest.stat().st_mode & 0o777, 0o600)
        self.advance(86400 - 1)
        self.assertEqual(self.run_check(slug), {**result, "cached": True})
        self.assertEqual(self.read(), stored)
        self.assertEqual(len(self.calls), len(targets))
        self.advance(1)
        self.assertFalse(self.run_check(slug)["cached"])
        self.assertEqual(len(self.calls), 2 * len(targets))

    def test_failures_do_not_reinstate_changed_fields(self):
        slug = "hkust-msba"
        url = next(f["url"] for f in self.reviews[slug]["facts"] if "deadlines" in f["fields"])
        original = self.pages[url]
        self.pages[url] = "Changed date"
        updated = self.run_check(slug)
        self.assertEqual(updated["status"], "changed")
        self.assertIn("deadlines", updated["changed"])
        self.advance(86400)
        self.fail.add(url)
        failed = self.run_check(slug)
        self.assertEqual(failed["status"], "changed")
        self.assertEqual(failed["changed"], updated["changed"])
        self.assertEqual(failed["failed"], 1)
        stored = self.read()
        record = _catalog(
            self.now().date(), "00:00", (str(self.dest), self.dest.stat().st_mtime_ns)
        )[slug]
        self.assertIsNone(record["next_deadline"])
        self.assertEqual(record["status"], "changed")
        self.assertEqual(stored["history"][0]["before"], "matched")
        self.assertEqual(stored["history"][1]["after"], "changed")
        self.assertEqual(
            stored["counts"], Counter(r["status"] for r in stored["programs"].values())
        )
        self.advance(1799)
        self.assertTrue(self.run_check(slug)["cached"])
        self.fail.clear()
        self.pages[url] = original
        self.advance(1)
        self.calls.clear()
        self.assertEqual(self.run_check(slug)["status"], "matched")
        self.assertEqual(self.calls, [url])  # other successful pages are still fresh

    def test_unverified_pages_need_review_and_failures_retry_after_30_minutes(self):
        slug = "nus-msba"
        url = self.leads[slug]["url"]
        self.fail.add(url)
        failed = self.run_check(slug)
        self.assertEqual((failed["ok"], failed["status"], failed["failed"]), (True, "failed", 1))
        self.advance(1799)
        self.assertTrue(self.run_check(slug)["cached"])
        self.assertEqual(self.calls, [url])
        self.fail.clear()
        self.advance(1)
        self.assertEqual(self.run_check(slug)["status"], "needs_review")
        self.assertEqual(self.calls, [url, url])
        self.assertEqual(self.read()["counts"]["needs_review"], 1)

    def test_shared_source_caches_verdict_per_quote_not_per_project(self):
        first, second = "cityu-ma-gbm", "cityu-msc-aib"
        fact = self.reviews[first]["facts"][0]
        self.pages[fact["url"]] = fact["quote"].replace(" … ", " ")
        self.assertEqual(self.run_check(first)["status"], "matched")
        self.assertEqual(self.read()["programs"][second], self.baseline["programs"][second])
        self.advance(86399)
        result = self.run_check(second)
        self.assertEqual((result["status"], result["cached"]), ("changed", True))
        self.assertEqual(self.calls, [fact["url"]])
        self.assertNotIn(fact["quote"], self.dest.read_text(encoding="utf-8"))
        self.advance(1)
        self.assertFalse(self.run_check(second)["cached"])

    def test_lock_and_atomic_failure(self):
        with (self.directory / "report.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertEqual(self.run_check("nus-msba"), dict(ok=False, reason="busy"))
        self.assertFalse(self.calls)
        self.run_check("nus-msba")
        before = self.dest.read_bytes()
        with patch.object(worker.os, "replace", side_effect=OSError("disk full")):
            result = self.run_check("hkust-msba")
        self.assertEqual(result, dict(ok=False, reason="unavailable"))
        self.assertEqual(self.dest.read_bytes(), before)
        self.assertFalse(list(self.directory.glob(".check-*.tmp")))

    def test_bad_report_and_old_release(self):
        self.dest.write_text("{")
        self.assertEqual(self.run_check("hkust-msba"), dict(ok=False, reason="unavailable"))
        self.assertFalse(self.calls)
        self.dest.write_text(json.dumps({"release": "old", "programs": {}}))
        self.assertTrue(self.run_check("hkust-msba")["ok"])
        self.assertEqual(self.read()["release"], release())
        self.assertEqual(len(self.read()["programs"]), 106)

    def test_cli_is_single_line_and_never_echoes_errors(self):
        for slug in (
            "https://example.invalid/?token=private",
            "not-a-slug",
            "../report",
            "nus-msba",
        ):
            out = StringIO()
            self.fail.add(self.leads["nus-msba"]["url"])
            with patch.object(Path, "cwd", return_value=self.directory), patch.object(
                sys, "argv", ["app", "--catalog-check", slug]
            ), patch.object(worker.Reader, "fetch", side_effect=self.fetch), redirect_stdout(out):
                worker.main()
            self.assertEqual(len(out.getvalue().splitlines()), 1)
            self.assertNotIn("private", out.getvalue())
            result = json.loads(out.getvalue())
            if slug == "nus-msba":
                self.assertEqual(
                    set(result),
                    {"ok", "slug", "status", "changed", "checked_at", "cached", "failed", "total"},
                )
                self.assertEqual(result["status"], "failed")
            else:
                self.assertEqual(result, dict(ok=False, reason="invalid"))
        self.assertEqual(len(self.calls), 1)

    def test_real_reader_honours_robots_and_persists_delay_across_jobs(self):
        timeline = []

        def fake(request, **kwargs):
            url = request.full_url
            timeline.append((self.elapsed, url))
            if url.endswith("/robots.txt"):
                return Response("User-agent: *\nAllow: /\nCrawl-delay: 7\n")
            return Response(self.pages[url])

        with patch.object(OpenerDirector, "open", side_effect=fake):
            for slug in ("cityu-ma-gbm", "cityu-msfms"):
                self.assertEqual(worker.run(slug, self.directory)["status"], "matched")
        self.assertEqual([t for t, _ in timeline], [0, 7, 14, 21])
        self.assertTrue(timeline[0][1].endswith("/robots.txt"))
        self.assertTrue(timeline[2][1].endswith("/robots.txt"))

    def test_restricted_or_untrusted_transport(self):
        with patch.object(
            OpenerDirector, "open", return_value=Response("User-agent: *\nDisallow: /\n")
        ) as http:
            self.assertEqual(worker.run("nus-msba", self.directory)["status"], "failed")
            self.assertEqual(http.call_count, 1)
            self.assertTrue(http.call_args.args[0].full_url.endswith("/robots.txt"))
        handler = next(h for h in worker.Reader().opener.handlers if isinstance(h, HTTPSHandler))
        self.assertTrue(handler._context.check_hostname)
        self.assertEqual(handler._context.verify_mode, ssl.CERT_REQUIRED)

    def test_restricted_host_stays_blocked_for_a_different_page(self):
        def respond(request, **kwargs):
            if request.full_url.endswith("/robots.txt"):
                return Response("User-agent: *\nAllow: /\n")
            return Response("noindex,nofollow")

        with patch.object(OpenerDirector, "open", side_effect=respond) as http:
            self.assertEqual(worker.run("cityu-ma-gbm", self.directory)["status"], "failed")
            self.assertEqual(http.call_count, 2)
            self.assertEqual(worker.run("cityu-msfms", self.directory)["status"], "failed")
            self.assertEqual(http.call_count, 2)
            self.advance(1800)
            self.assertEqual(worker.run("cityu-msfms", self.directory)["status"], "failed")
            self.assertEqual(http.call_count, 4)

    def test_robots_wait_never_shortened_for_desktop_timeout(self):
        with patch.object(
            OpenerDirector,
            "open",
            return_value=Response("User-agent: *\nAllow: /\nCrawl-delay: 180\n"),
        ) as http:
            result = worker.run("cityu-ma-gbm", self.directory)
            self.assertTrue(result["ok"])
            self.assertEqual(result["status"], "failed")
            self.assertEqual(http.call_count, 1)
            self.assertEqual(self.elapsed, 0)
            self.assertEqual(worker.run("cityu-msfms", self.directory)["status"], "failed")
            self.assertEqual(http.call_count, 1)

    def test_no_untrusted_catalog_redirect_or_damaged_report_in_output(self):
        def redirect(_url):
            return "https://unknown.example/path?private=1", "ok", "Untrusted"

        with patch.object(worker.Reader, "fetch", side_effect=redirect):
            result = worker.run("nus-msba", self.directory)
        self.assertEqual(result["status"], "failed")
        self.assertNotIn("unknown.example", self.dest.read_text())
        report = self.read()
        report["programs"]["nus-msba"]["changed"] = ["private?parameters"]
        self.dest.write_text(json.dumps(report))
        self.assertEqual(self.run_check("nus-msba"), dict(ok=False, reason="unavailable"))

    def test_history_bounded_and_ignored_on_new_release(self):
        for i in range(worker.HISTORY + 1):
            self.assertTrue(self.run_check("nus-msba")["ok"])
            self.advance(86400)
        report = self.read()
        self.assertEqual(len(report["history"]), worker.HISTORY)
        self.assertEqual(report["history"][0]["before"], "needs_review")
        report["release"] = "old"
        self.dest.write_text(json.dumps(report))
        self.assertFalse(self.run_check("nus-msba")["cached"])
        self.assertEqual(len(self.read()["history"]), 1)

    def test_offline_sweep_uses_only_distinct_public_sources(self):
        expected = set()
        for slug, lead in self.leads.items():
            with self.subTest(slug=slug):
                facts = self.reviews[slug]["facts"]
                expected.update({fact["url"] for fact in facts} or {lead["url"]})
                result = self.run_check(slug)
                self.assertTrue(result["ok"])
                self.assertEqual(result["status"], "matched" if facts else "needs_review")
        self.assertEqual(Counter(self.calls), Counter(expected))
        self.assertEqual(self.read()["counts"], {"matched": 97, "needs_review": 9})
