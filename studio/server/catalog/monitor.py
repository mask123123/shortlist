"""Periodic public-source comparison. One job per school, independent of student accounts."""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import time

from . import _read, ROOT, release
from .audit import _normalize
from .verify import domain, Reader


def now():
    return datetime.now(timezone.utc).isoformat()


def targets():
    by_school = defaultdict(set)
    for row in _read("leads.json"):
        by_school[domain(row["url"])].add(row["url"])
    for review in _read("reviewed.json").values():
        for fact in review.get("facts", []):
            by_school[domain(fact["url"])].add(fact["url"])
    if None in by_school:
        raise ValueError("Only HTTPS pages at reviewed universities are allowed")
    return by_school


def download(group):
    fetcher = Reader()
    for url in sorted(group):
        try:
            final, status, text = fetcher.fetch(url)
        except Exception as exc:
            final, status, text = url, "failed_" + type(exc).__name__, ""
        yield url, dict(text=_normalize(text), status=status, at=now(), redirected=final != url)


def from_cache(directory):
    pages = {}
    leads = {p["slug"]: p["url"] for p in _read("leads.json")}
    for path in directory.glob("*.json"):
        if not path.with_suffix(".txt").is_file():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        if not {"status", "checked_at", "url", "slug"} <= data.keys():
            continue
        text = path.with_suffix(".txt").read_text(encoding="utf-8")
        if data["status"] == "ok" and sha256(text.encode()).hexdigest() != data.get("digest"):
            raise ValueError("Cached text is inconsistent with its digest")
        url = data["url"]
        page = dict(
            text=_normalize(text), status=data["status"], at=data["checked_at"], redirected=False
        )
        if data["status"] == "ok" or url not in pages:
            pages[url] = page
        if leads.get(data["slug"]) and leads[data["slug"]] != url:
            pages.setdefault(leads[data["slug"]], dict(page, redirected=True))
    return pages


def compare(pages, previous=None):
    """Store only verdicts, dates, digests and changed fields. Never publish fetched HTML."""
    reviews = _read("reviewed.json")
    result = {}
    for lead in _read("leads.json"):
        slug = lead["slug"]
        review = reviews.get(slug, {})
        facts = review.get("facts", [])
        urls = {f["url"] for f in facts} or {lead["url"]}
        changed, failed, observed = set(), set(), []
        for url in urls:
            page = pages.get(url)
            if page:
                observed.append(page["at"])
            if not page or page["status"] != "ok":
                failed.add(url)
        for fact in facts:
            url = fact["url"]
            if url in failed:
                continue
            if any(_normalize(q) not in pages[url]["text"] for q in fact["quote"].split(" … ")):
                changed.update(fact["fields"])
        # Never let a failed refresh bring previously invalidated facts back into use.
        before = (previous or {}).get("programs", {}).get(slug, {})
        if failed:
            for fact in facts:
                if fact["url"] in failed:
                    changed.update(set(fact["fields"]) & set(before.get("changed", [])))
        status = (
            "changed" if changed else "failed" if failed else "matched" if facts else "needs_review"
        )
        result[slug] = dict(
            status=status,
            checked_at=max(observed, default=None),
            changed=sorted(changed),
            total=len(urls),
            failed=len(failed),
        )
    return dict(
        release=release(),
        completed_at=now(),
        programs=result,
        counts=dict(Counter(row["status"] for row in result.values())),
        pages={
            url: dict(
                status=p["status"],
                at=p["at"],
                digest=sha256(p["text"].encode()).hexdigest() if p["text"] else None,
            )
            for url, p in pages.items()
            if domain(url)
        },
    )


def save(dest, report):
    temp = dest.with_suffix(".tmp")
    temp.write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
    temp.replace(dest)
    print(report["completed_at"], "programs", len(report["programs"]), report["counts"], flush=True)


def persist_history(dest, previous, report):
    history = dest.parent / "history"
    history.mkdir(exist_ok=True)
    delta = {}
    for key, value in report["programs"].items():
        prior = previous.get("programs", {}).get(key, {})
        if prior.get("status") != value["status"] or prior.get("changed") != value["changed"]:
            delta[key] = dict(
                before=prior.get("status"), after=value["status"], fields=value["changed"]
            )
    stamp = report["completed_at"].split(".")[0].replace(":", "-")
    path = history / f"delta-{stamp}.json"
    path.write_text(
        json.dumps(
            dict(release=report["release"], counts=report["counts"], changes=delta),
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    for file in sorted(history.glob("delta-????-??-??T??-??-??.json"))[:-30]:
        file.unlink()


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--cache", type=Path, help="Offline verification against local catalog.verify output"
    )
    parser.add_argument("--output", type=Path, default=os.environ.get("CATALOG_REPORT"))
    parser.add_argument("--daily", action="store_true", help="Run at most once in 24 hours")
    args = parser.parse_args()
    if not args.output or (args.daily and args.cache):
        parser.error("Set --output or CATALOG_REPORT. --daily cannot replay a cache.")
    args.output.parent.mkdir(exist_ok=True, parents=True)
    # Advisory lock on a shared volume prevents overlapping scheduled and manual probes.
    import fcntl

    with args.output.with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        while True:
            previous = {}
            if args.output.exists() or args.daily:
                start = args.output if args.output.exists() else ROOT / "baseline.json"
                previous = json.loads(start.read_text(encoding="utf-8"))
                if previous.get("release") != release() and args.daily:
                    # A new reviewed release supersedes the older volume. Avoid immediately
                    # repeating an online scan just because the image was upgraded.
                    previous = _read("baseline.json")
                    if previous.get("release") == release():
                        save(args.output, previous)
                elif not args.output.exists() and previous.get("release") == release():
                    save(args.output, previous)
                if previous.get("release") != release():
                    previous = {}
                elif args.daily:
                    age = time.time() - datetime.fromisoformat(previous["completed_at"]).timestamp()
                    if age < 86400:
                        time.sleep(min(86400, 86400 - age))
                        continue
            if args.cache:
                pages = from_cache(args.cache)
            else:
                pages = {}
                with ThreadPoolExecutor(max_workers=4) as pool:
                    for group in pool.map(lambda g: dict(download(g)), targets().values()):
                        pages.update(group)
            current = compare(pages, previous)
            persist_history(args.output, previous, current)
            save(args.output, current)
            if not args.daily:
                break


if __name__ == "__main__":
    run()
