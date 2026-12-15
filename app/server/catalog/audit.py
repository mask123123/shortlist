"""Audit the committed release offline; optionally compare it with a freshly fetched snapshot."""

from __future__ import annotations

import argparse
from collections import Counter
from datetime import date
import json
from pathlib import Path
import re

from . import _assemble, _read
from .verify import domain


def _normalize(text):
    return " ".join(text.replace("\u200b", "").casefold().split())


def _pages(folder):
    if folder is None:
        return {}
    result = {}
    for meta in folder.glob("*.json"):
        if not meta.with_suffix(".txt").exists():
            continue
        data = json.loads(meta.read_text(encoding="utf-8"))
        if data.get("status") == "ok":
            result[data["url"]] = _normalize(meta.with_suffix(".txt").read_text(encoding="utf-8"))
    return result


def audit(pages: Path | None = None, as_of: date | None = None):
    leads = _read("leads.json")
    reviewed = _read("reviewed.json")
    snapshot = _pages(pages)
    errors, rows, sources = [], [], set()
    day = as_of or date.today()
    ids = {p["slug"] for p in leads}
    if len(ids) != len(leads):
        errors.append("Duplicate slugs")
    if reviewed.keys() - ids:
        errors.append("Unknown review slugs")
    for lead in leads:
        slug = lead["slug"]
        school = domain(lead["url"])
        if not school or not re.fullmatch(r"[a-z0-9-]+", slug):
            errors.append(f"{slug}: invalid slug or non-official page")
        review = reviewed.get(slug, {})
        seen = set()
        for fact in review.get("facts", []):
            url, quote = fact["url"], fact["quote"]
            fields = set(fact["fields"])
            if fields & seen:
                errors.append(f"{slug}: repeated fields {sorted(fields & seen)}")
            seen.update(fields)
            if domain(url) != school or not quote.strip():
                errors.append(f"{slug}: missing quote or source outside university")
            date.fromisoformat(fact["checked_at"])
            if fact["status"] not in ("conflict", "verified"):
                errors.append(f"{slug}: invalid review status")
            sources.add(url)
            if pages is not None:
                text = snapshot.get(url)
                if text is None:
                    errors.append(f"{slug}: missing page {url}")
                elif any(_normalize(q) not in text for q in quote.split(" … ")):
                    errors.append(f"{slug}: evidence changed on {url}: {quote}")
        program = _assemble(lead, review, day)
        if program["tuition"] is not None:
            if program["tuition_basis"] not in {"total", "per_credit", "annual"}:
                errors.append(f"{slug}: unknown fee basis")
            if program["tuition_currency"] not in {"HKD", "SGD"} or program["tuition"] <= 0:
                errors.append(f"{slug}: invalid fee")
        if program["deadlines"] and not program["cycle"]:
            errors.append(f"{slug}: deadlines without cycle")
        for deadline in program["deadlines"]:
            if not deadline.get("round"):
                errors.append(f"{slug}: deadline without scope")
            date.fromisoformat(deadline["date"])
        rows.append(program)
    summary = {
        "as_of": day.isoformat(),
        "programs": len(rows),
        "sources": len(sources),
        "regions": dict(Counter(p["country"] for p in rows)),
        "status": dict(Counter(p["status"] for p in rows)),
        "schools": dict(Counter(p["school"] for p in rows)),
        "with_upcoming_deadline": sum(bool(p["next_deadline"]) for p in rows),
        "tuition_basis": dict(Counter(p["tuition_basis"] or "unknown" for p in rows)),
        "verified_fields": dict(Counter(k for p in rows for k in p["verified_fields"])),
        "conflicts": [p["slug"] for p in rows if p["status"] == "conflict"],
        "unavailable": [p["slug"] for p in rows if p["status"] == "unavailable"],
        "checked_page_text": pages is not None,
        "errors": sorted(set(errors)),
    }
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pages", type=Path, help="Directory produced by catalog.verify --pages")
    parser.add_argument("--as-of", type=date.fromisoformat)
    args = parser.parse_args()
    summary = audit(args.pages, args.as_of)
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    raise SystemExit(bool(summary["errors"]))
