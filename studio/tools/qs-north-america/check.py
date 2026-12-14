"""Offline smoke tests for catalogue extraction and the generated QS candidates."""

import json
import re
from collections import Counter
from datetime import date
from urllib.parse import urlsplit

from bs4 import BeautifulSoup
from collect import DATA, SCHOOLS, SOURCES, parse


def check_markup():
    html = """
    <li class="fos-program"><a href="/test">Accounting (MPS)</a></li>
    <li class="fos-program"><a href="/test">Accounting (PhD)</a></li>
    <li class="fos-program"><a href="/test">Accounting (Certificate)</a></li>
    <li class="item"><a href="/graduate/ma"><span class="title">Language (MA)</span></a></li>
    <li class="item"><a href="/graduate/d"><span class="title">Language (PhD)</span></a></li>
    <li class="item"><a href="/graduate/b"><span class="title">Language (BA/MA)</span></a></li>
    <li class="item"><a href="/undergraduate/foo"><span class="title">Language (MA)</span></a></li>
    <li class="ma">Language (<a href="/x">BA</a>, <a href="/y">MA</a>, <a href="/z">PhD</a>)</li>
    """
    page = BeautifulSoup(html, "html.parser")
    for key, expected in (
        ("cornell", ("Accounting", "MPS")),
        ("nyu", ("Language", "MA")),
        ("bu", ("Language", "MA")),
    ):
        assert [(n, d) for n, d, _ in parse(key, page)] == [expected], key


def check_results():
    programs = json.loads((DATA / "programs.json").read_text())
    schools = json.loads((DATA / "schools.json").read_text())
    counts = Counter(row["domain"] for row in programs)
    assert set(counts) == set(SOURCES) == set(SCHOOLS)
    assert counts == {s["domain"]: s["count"] for s in schools}
    seen = set()
    for row in programs:
        domain = row["domain"]
        assert row["school"] == SCHOOLS[domain]
        assert date.fromisoformat(row["fetched"])
        assert row["name"].strip() and row["degree"].strip()
        assert not re.fullmatch(
            r"Ph\.?D\.?|M\.?D\.?|DPhil|B[A-Z]+|Certificate", row["degree"]
        )
        for key in ("url", "source"):
            parts = urlsplit(row[key])
            assert parts.scheme == "https" and ("." + (parts.hostname or "")).endswith(
                "." + domain
            )
        identity = (domain, row["name"], row["degree"])
        assert identity not in seen, identity
        seen.add(identity)
    print(f"Checked {len(programs)} listings across {len(counts)} universities.")


if __name__ == "__main__":
    check_markup()
    check_results()
