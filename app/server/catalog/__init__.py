"""Offline catalog. Only reviewed, evidenced fields can drive a deadline or a hard comparison."""

from __future__ import annotations

from copy import deepcopy
from datetime import date, datetime, timezone, timedelta
from functools import lru_cache
import json
import os
import sqlite3
from contextlib import closing
from hashlib import sha256
from pathlib import Path
from typing import Any

from .matching import match_program

__all__ = ["list_programs", "get_program", "match_program"]
ROOT = Path(__file__).parent
LOCAL = timezone(timedelta(hours=8))
NULLABLE = "city cycle duration_months tuition tuition_currency tuition_basis tuition_text english_policy ielts ielts_min toefl toefl_legacy test_policy requirements credits structure application_fee".split()


def _read(name: str):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _translated_names() -> dict[str, str]:
    # Display translations are separate from verified admissions evidence.
    return _read("program_names_zh.json")


@lru_cache(maxsize=1)
def release():
    return sha256(
        (ROOT / "reviewed.json").read_bytes() + (ROOT / "leads.json").read_bytes()
    ).hexdigest()


def report_file():
    configured = os.getenv("CATALOG_REPORT")
    path = Path(configured) if configured else ROOT / "baseline.json"
    try:
        return (str(path), path.stat().st_mtime_ns)
    except OSError:
        fallback = ROOT / "baseline.json"
        return (str(fallback), fallback.stat().st_mtime_ns) if fallback.exists() else ("", 0)


def checked_review(review, observation):
    """Discard affected assertions before computing any student-specific criteria."""
    if not observation:
        return review
    result = deepcopy(review)
    warnings = result.setdefault("warnings", [])
    invalid = set(observation["changed"])
    if observation["failed"]:
        warnings.append("最近自动检查有页面无法访问。保留上次人工核实记录，请再次查阅官网。")
    if observation["status"] == "needs_review":
        warnings.append("项目页面已可访问，招生条件仍需人工核实。")
    if invalid:
        warnings.append("部分官网原文已变化。相关字段暂停匹配及生成新提醒，等待复核。")
        if "cycle" in invalid:
            invalid.add("deadlines")
        for fact in result.get("facts", []):
            if invalid.intersection(fact["fields"]):
                fact["status"] = "changed"
    return result


def _assemble(lead: dict, review: dict, today: date, local_time: str = "00:00") -> dict:
    p = {key: None for key in NULLABLE}
    p.update(
        {
            key: lead[key]
            for key in ("slug", "school", "name", "field", "country", "url", "city")
            if key in lead
        }
    )
    p.update(
        courses=[], deadlines=[], evidence=[], warnings=[], verified_at=None, status="unverified"
    )
    if translation := _translated_names().get(p["name"]):
        p["name_zh"] = translation
    reviewed = set()
    evidence = p["evidence"]
    for item in review.get("facts", []):
        meta = {key: value for key, value in item.items() if key != "fields"}
        for field, value in item["fields"].items():
            if value is None:
                continue
            evidence.append(dict(meta, field=field, value=value))
            if item["status"] == "verified":
                reviewed.add(field)
                p[field] = value
                p["verified_at"] = max(item["checked_at"], p["verified_at"] or "")
    # Never silently promote a historic field. Link to the discovery source separately.
    for field in [
        "duration_months",
        "cycle",
        "tuition_text",
        "deadlines",
        "english_policy",
        "test_policy",
        "requirements",
        "courses",
        "credits",
        "structure",
    ]:
        if field not in lead or field in reviewed:
            continue
        source = (
            "curriculum_url" if field in ("credits", "courses", "structure") else "application_url"
        )
        value = lead[field]
        evidence.append(
            dict(
                field=field,
                value=value,
                url=lead.get(source, p["url"]),
                status="unverified",
                quote="",
                checked_at=None,
            )
        )
        if field in ("credits", "courses", "structure"):
            p[field] = value
    p["audit"] = review.get("audit")
    p["verified_fields"] = sorted(reviewed)
    p["warnings"].extend(review.get("warnings", []))
    if review.get("failure"):
        p["warnings"].append(review["failure"])
    if any(e["status"] == "conflict" for e in evidence):
        p["status"] = "conflict"
    elif reviewed:
        core = {"cycle", "tuition", "deadlines", "english_policy", "requirements"}
        p["status"] = "verified" if core <= reviewed else "partial"
    elif review.get("failure"):
        p["status"] = "unavailable"
    if not reviewed:
        p["warnings"].append("暂无独立核验的招生信息，请查看项目官网。")
    if p["courses"] and "courses" not in reviewed:
        p["warnings"].append("历史课程清单待核实，具体开课以当年教学安排为准。")
    if any(d.get("time") == "12:00" for d in p["deadlines"]):
        p["warnings"].append("所列轮次于香港时间当日中午 12:00 截止。")
    if p["deadlines"]:
        p["warnings"].append("按全日制、非本地申请场景整理，仅展示已核实轮次。")
    p["next_deadline"] = min(
        (
            d["date"]
            for d in p["deadlines"]
            if date.fromisoformat(d["date"]) > today
            or (
                date.fromisoformat(d["date"]) == today
                and (not d.get("time") or local_time < d["time"])
            )
        ),
        default=None,
    )
    if not p["next_deadline"]:
        p["warnings"].append("暂无核实过的后续截止日，不代表申请已关闭。")
    return p


@lru_cache(maxsize=1)
def _catalog(today: date, local_time: str = "00:00", report=("", 0), advisor_db="") -> dict[str, dict[str, Any]]:
    data = _read("reviewed.json")
    observations = {}
    if report[0]:
        try:
            snapshot = json.loads(Path(report[0]).read_text(encoding="utf-8"))
            if snapshot.get("release") != release():
                snapshot = _read("baseline.json")
            if snapshot.get("release") == release():
                observations = snapshot.get("programs", {})
        except (OSError, ValueError):
            pass
    programs = {}
    for lead in _read("leads.json"):
        slug = lead["slug"]
        observation = observations.get(slug)
        review = checked_review(data.get(slug, {}), observation)
        program = _assemble(lead, review, today, local_time)
        if observation:
            program["monitor"] = observation
            if observation["changed"]:
                program["status"] = "changed"
        programs[slug] = program
    # The 106 reviewed records take priority. Advisor courses are leads, never verified criteria.
    if advisor_db:
        uri = Path(advisor_db).resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True)) as db:
            db.row_factory = sqlite3.Row
            for row in db.execute("""
                SELECT p.slug, p.school, p.program_name AS name, p.field, p.country, p.city,
                       p.official_url AS url, c.courses, c.source_url AS curriculum_url,
                       c.retrieved_at
                FROM programs p LEFT JOIN curriculum c ON c.program_id = p.id
            """):
                if row["slug"] in programs:
                    continue
                lead = dict(row)
                courses = json.loads(lead.pop("courses") or "[]")
                if courses and lead["curriculum_url"]:
                    lead["courses"] = [{"name": c["name"]} for c in courses if c.get("name")]
                program = _assemble(lead, {}, today, local_time)
                for fact in program["evidence"]:
                    fact["checked_at"] = row["retrieved_at"]
                programs[row["slug"]] = program
    return programs


def _current():
    now = datetime.now(LOCAL)
    return _catalog(now.date(), now.strftime("%H:%M"), report_file(), os.getenv("CATALOG_DB", ""))


def list_programs() -> list[dict]:
    """A fresh view, using the local civil date of Hong Kong and Singapore."""
    return deepcopy(list(_current().values()))


def get_program(slug: str) -> dict | None:
    if slug.startswith("qs-"):
        from .world import lookup

        lead = lookup(slug)
        if not lead:
            return None
        p = _assemble(lead, {}, datetime.now(LOCAL).date())
        p.update(
            {
                k: lead[k]
                for k in (
                    "qs_rank",
                    "school_zh",
                    "domain",
                    "source",
                    "fetched",
                    "degree",
                )
            }
        )
        if lead.get("archived"):
            p["archived"] = True
        return p
    return deepcopy(_current().get(slug))
