"""Combine four public university exports into a reviewable candidate list."""

import json
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / ".runtime" / "qs-pacific"
NAMES = {
    row["domain"]: row["name"]
    for row in json.loads((ROOT / "server/catalog/qs2027.json").read_text())
}


def records():
    for url, row in json.loads((DATA / "handbook.json").read_text()).items():
        title = re.fullmatch(r"[A-Z]?\d+ - (.+?) - Monash University", row["title"])
        if (
            title
            and re.search(r"\bMaster\b", title[1])
            and not re.search(r"\b(Bachelor|Doctor)\b", title[1])
        ):
            yield (
                "monash.edu",
                {"name": title[1], "url": url, "source": url, "fetched": row["fetched"]},
            )
    for row in json.loads((DATA / "anu.json").read_text()):
        if row["career"] in {"Research", "Postgraduate"} and row["name"].startswith(
            ("Master ", "Executive Master ")
        ):
            yield "anu.edu.au", row
    for row in json.loads((DATA / "nus.json").read_text()):
        if re.search(r"\b(Master|MA|MEng|MSc|MSocSc|LLM|MBA)\b", row["name"]):
            yield "nus.edu.sg", row
    for row in json.loads((DATA / "uq.json").read_text()):
        yield "uq.edu.au", row


def main():
    results = {}
    for domain, row in records():
        for key in ("source", "url"):
            link = urlsplit(row[key])
            if link.scheme != "https" or not link.netloc.endswith("." + domain):
                raise ValueError("Non-academic or cross-domain source")
        title = " ".join(row["name"].split())
        degree = re.search(r"\b(MA|MEng|MSc|MSocSc|LLM|MBA|MPhil)\b", title)
        if len(title) < 4 or len(title) > 230 or "Bachelor" in title:
            raise ValueError("Check title " + title)
        # Preserve distinct programme codes attached to the same award title.
        data = {
            "school": NAMES[domain],
            "name": title,
            "degree": degree[1] if degree else "Master",
            "url": row["url"],
            "source": row["source"],
            "domain": domain,
            "fetched": row["fetched"],
        }
        results[domain, title, row["url"]] = data
    rows = [results[k] for k in sorted(results)]
    print(len(rows), Counter(row["domain"] for row in rows))
    target = DATA / "programs.json"
    temp = target.with_suffix(".new")
    temp.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n")
    temp.replace(target)


if __name__ == "__main__":
    main()
