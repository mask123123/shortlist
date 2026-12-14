"""Merge public master programme snapshots. No user database or student data is read."""

import hashlib
import json
import re
from collections import Counter
from datetime import date
from pathlib import Path

from fetch import SCHOOLS, allowed

CATALOG = Path("server/catalog")
FEEDS = ("public", "china", "jk", "na", "uk", "add", "pacific", "more")
TARGET = CATALOG / "masters.json"


def norm(text):
    return re.sub(r"[\W_]+", "", text.casefold())


def title(name):
    s = re.sub(r"\bmaster of science\b", "msc", name.lower())
    s = re.sub(r"\bmaster of arts\b", "ma", s)
    s = re.sub(r"\bmaster of business administration\b", "mba", s)
    return norm(re.sub(r"\b(in|of|and|the|pgd|part.time|full.time)\b", "", s))


def write():
    rows = {}
    # An existing HK/SG programme retains its id, evidence, requirements and review history.
    seen = set()
    aliases = {}

    def add(d, name, degree, url, source, fetched, slug=""):
        if not (allowed(url, d) and allowed(source, d)):
            raise ValueError((d, url, source))
        if any(c in url + source for c in "\n\r\t\\") or len(url) > 2500:
            raise ValueError(d)
        # The Mac browser blocks double slashes and payment-like paths.
        # Preserve the original restrictions for the French word "chargé".
        if d == "bu.edu" and url.endswith("//"):
            url = url[:-1]
        if d == "sorbonne-universite.fr" and "sociologie-charge-e-d-etudes" in url:
            url = source
        name = " ".join(name.split())
        degree = " ".join(degree.split())
        if not name or not degree or "utm_" in url or "utm_" in source:
            raise ValueError((d, name))
        if fetched:
            date.fromisoformat(fetched)
        if re.fullmatch(r"masters?|master[’\x27]s", degree, re.IGNORECASE):
            degree = "Master"
        degree_key = (
            ""
            if degree.lower() in ("masters", "master", "master's")
            or re.search(
                r"(?<!\w)" + re.escape(degree) + r"(?!\w)", name, re.IGNORECASE
            )
            else norm(degree)
        )
        key = (d, title(name), degree_key)
        if key in seen:
            return
        if not slug and (d, url.rstrip("/").lower()) in aliases:
            return
        if slug:
            aliases[d, url.rstrip("/").lower()] = slug
        else:
            slug = (
                "qs-"
                + d.replace(".", "-")
                + "-"
                + hashlib.sha256("|".join(key).encode()).hexdigest()[:20]
            )
        seen.add(key)
        assert slug not in rows
        rows[slug] = {
            "domain": d,
            "slug": slug,
            "name": name,
            "degree": degree,
            "url": url,
            "source": source,
            "fetched": fetched,
        }

    for lead in json.loads((CATALOG / "leads.json").read_text()):
        d = next((k for k in SCHOOLS if allowed(lead["url"], k)), None)
        if d:
            add(d, lead["name"], "Master", lead["url"], lead["url"], None, lead["slug"])
    for region in FEEDS:
        p = Path(".runtime/qs-" + region + "/programs.json")
        if not p.is_file():
            raise ValueError("Missing input: " + region)
        for item in json.loads(p.read_text()):
            d = item["domain"]
            if d not in SCHOOLS:
                raise ValueError(d)
            add(
                d,
                item["name"],
                item["degree"],
                item["url"],
                item["source"],
                item["fetched"][:10],
            )
    counts = Counter(x["domain"] for x in rows.values())
    print(
        len(rows),
        "records",
        len(counts),
        "schools. Missing:",
        SCHOOLS.keys() - counts.keys(),
    )
    if set(counts) != set(SCHOOLS) or len(rows) < 10000:
        raise ValueError("Incomplete input. Preserve the previous directory.")
    if {r["domain"] for r in rows.values() if r["fetched"]} != set(SCHOOLS):
        raise ValueError("Missing fresh directory. Check collectors.")
    if TARGET.exists():
        old = json.loads(TARGET.read_text())
        previous = Counter(r["domain"] for r in old if not r.get("archived"))
        drops = [d for d, n in previous.items() if counts[d] < 0.85 * n]
        if drops:
            raise ValueError("Coverage fell by >15% for: " + ", ".join(drops))
        if sum(previous.values()) > len(rows) * 1.03:
            raise ValueError(
                "Unexpected catalogue decrease. Review inputs before replacing snapshot."
            )
        # Hide removed rows from new searches, but retain saved applications and bookmarks.
        for r in old:
            if r["slug"].startswith("qs-") and r["slug"] not in rows:
                rows[r["slug"]] = {**r, "archived": True}
    items = sorted(
        rows.values(),
        key=lambda r: (
            SCHOOLS[r["domain"]]["rank"],
            r["domain"],
            r["name"].casefold(),
            r["degree"],
            r["slug"],
        ),
    )
    tmp = TARGET.with_suffix(".tmp")
    tmp.write_text(
        "[\n"
        + ",\n".join(
            json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in items
        )
        + "\n]\n"
    )
    tmp.replace(TARGET)


if __name__ == "__main__":
    write()
