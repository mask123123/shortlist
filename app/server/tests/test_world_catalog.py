import json
from datetime import date
from urllib.parse import urlsplit

from catalog import ROOT, list_programs, world


def test_translated_program_search_preserves_original():
    name = "商业分析理学硕士"
    results = world.search(name, "hkust.edu.hk", "", 0, 24)
    assert any(
        p["slug"] == "hkust-msba" and p["name"] == "MSc in Business Analytics" and p["name_zh"] == name
        for p in results["items"]
    )


def test_public_master_snapshot():
    schools, records, entries = world.index()
    curated = {p["slug"] for p in list_programs()}
    assert len(records) == len(json.loads((ROOT / "masters.json").read_text()))
    assert len(entries) > 10000
    assert len(schools) == 102 and all(
        1 <= s["rank"] <= 100 and s["count"] for s in schools.values()
    )
    assert set(schools) == {p["domain"] for p, _ in entries if p["fetched"]}
    assert len({p["slug"] for p, _ in entries}) == len(entries)
    for key, p in records.items():
        d = p["domain"]
        assert d in schools and key == p["slug"] and len(key) < 128
        assert p["name"].strip() and p["degree"].strip()
        if key.startswith("qs-"):
            date.fromisoformat(p["fetched"])
        else:
            assert key in curated
        for field in ("url", "source"):
            u = urlsplit(p[field])
            assert (
                u.scheme == "https" and not u.username and not u.password and not u.port
            )
            allowed = [d] + (
                {
                    "durham.ac.uk": ["dur.ac.uk"],
                    "adelaide.edu.au": ["adelaideuni.edu.au"],
                    "hkust.edu.hk": ["hkust.hk"],
                    "isct.ac.jp": ["titech.ac.jp"],
                }.get(d, [])
            )
            assert any(
                u.hostname == h or u.hostname.endswith("." + h) for h in allowed
            ), p
