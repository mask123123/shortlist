"""Validate public catalogue records against the cached source pages."""

import json
from collections import Counter
from datetime import date
from urllib.parse import parse_qs, urlsplit

from collect import DATA, DURHAM, SCH, UCD, dublin, durham, oxford

if __name__ == "__main__":
    rows = json.loads((DATA / "programs.json").read_text())
    schools = json.loads((DATA / "schools.json").read_text())
    counts = Counter(i["domain"] for i in rows)
    assert set(counts) == {"ucd.ie", "durham.ac.uk", "ox.ac.uk"}
    assert {i["domain"]: i["count"] for i in schools} == counts
    expected = {}
    for scraper in [dublin, durham, oxford]:
        for row in scraper(False):
            expected.setdefault((row["domain"], row["name"], row["degree"]), row)
    assert list(expected.values()) == rows
    assert len({row["url"] for row in rows}) == len(rows)
    for row in rows:
        assert date.fromisoformat(row["fetched"])
        assert SCH[row["domain"]] == row["school"]
        assert row["name"] and row["degree"]
        assert row["degree"] not in ("PhD", "DPhil", "MD", "GradCert", "GradDip")
        if row["domain"] == "ucd.ie":
            assert row["source"] == UCD
            query = parse_qs(urlsplit(row["url"]).query)
            assert query["MAJR"][0] and query["p_tag"] == ["COURSE"]
        if row["domain"] == "durham.ac.uk":
            assert row["source"].startswith(DURHAM + "department/")
            assert row["url"].startswith(DURHAM + "programme/")
    print(f"Checked {len(rows)} listings across {len(counts)} universities.")
