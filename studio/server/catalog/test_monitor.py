import unittest
import json
import tempfile
from pathlib import Path
from datetime import date

from . import _catalog, _read, release
from .monitor import compare, targets
from .audit import _normalize


class MonitorTests(unittest.TestCase):
    def test_release_and_domains(self):
        baseline = _read("baseline.json")
        self.assertEqual(baseline["release"], release())
        self.assertEqual(len(targets()), 8)
        self.assertEqual(len(baseline["programs"]), 106)
        self.assertEqual(baseline["counts"], dict(matched=97, failed=9))

    def test_stale_quotes_are_suppressed_and_do_not_return_on_failure(self):
        facts = _read("reviewed.json")["hkust-msba"]["facts"]
        pages = {}
        for fact in facts:
            p = pages.setdefault(fact["url"], dict(status="ok", at="2026-12-14", text=""))
            p["text"] += " " + _normalize(fact["quote"])

        def observe(r):
            return r["programs"]["hkust-msba"]

        initial = compare(pages)
        self.assertEqual(observe(initial)["status"], "matched")
        pending = pages[facts[0]["url"]]
        original = pending["text"]
        pending["text"] = original.replace("jan 102027", "jan 152027")
        changed = compare(pages, initial)
        self.assertIn("deadlines", observe(changed)["changed"])
        pending["status"] = "failed"
        failed = compare(pages, changed)
        self.assertIn("deadlines", observe(failed)["changed"])
        with tempfile.TemporaryDirectory() as folder:
            p = Path(folder) / "report.json"
            p.write_text(json.dumps(failed))
            record = _catalog(date(2026, 12, 14), report=(str(p), 1))["hkust-msba"]
            self.assertIsNone(record["next_deadline"])
            self.assertEqual(record["ielts"], 6.5)
            self.assertEqual(record["status"], "changed")
            self.assertNotIn("deadlines", record["verified_fields"])
        pending.update(status="ok", text=original)
        recovered = compare(pages, failed)
        self.assertEqual(observe(recovered)["status"], "matched")


def test_first_daily_start_uses_release_without_repeating_scan(tmp_path, monkeypatch):
    from . import monitor
    from unittest.mock import Mock
    import pytest

    destination = tmp_path / "report.json"
    monkeypatch.setattr("sys.argv", ["catalog.monitor", "--daily", "--output", str(destination)])
    monkeypatch.setattr(
        monitor.time,
        "time",
        lambda: monitor.datetime.fromisoformat(_read("baseline.json")["completed_at"]).timestamp()
        + 5,
    )
    sleep = Mock(side_effect=InterruptedError)
    monkeypatch.setattr(monitor.time, "sleep", sleep)
    monkeypatch.setattr(monitor, "download", Mock(side_effect=AssertionError("unexpected network")))
    with pytest.raises(InterruptedError):
        monitor.run()
    sleep.assert_called_once_with(86395)
    first = json.loads(destination.read_text())
    assert first == _read("baseline.json")
    monitor.persist_history(destination, first, first)
    assert json.loads(next((tmp_path / "history").glob("*.json")).read_text())["changes"] == {}


def test_new_image_rejects_mismatched_volume_and_uses_current_release(tmp_path, monkeypatch):
    report = tmp_path / "older.json"
    monkeypatch.setenv("CATALOG_REPORT", str(report))
    from . import get_program

    assert get_program("hkust-msba")["monitor"]["status"] == "matched"
    report.write_text(json.dumps({"release": "previous", "programs": {}}))
    assert get_program("hkust-msba")["monitor"]["status"] == "matched"
