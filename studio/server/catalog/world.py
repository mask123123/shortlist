"""Ranked directory, isolated from the independently reviewed admissions facts."""

import re
from collections import Counter
from functools import lru_cache
from unicodedata import normalize

from . import _read, _translated_names

TERMS = {
    "计算机科学": "computer science",
    "计算机": "comput",
    "数据科学": "data science",
    "人工智能": "artificial intelligence",
    "金融": "financ",
    "会计": "account",
    "商业分析": "business analytics",
    "经济": "econom",
    "教育": "education",
    "管理": "management",
    "心理": "psycholog",
    "工程": "engineering",
    "法律": "law",
    "医学": "medic",
    "数学": "mathematic",
    "统计": "statistic",
    "建筑": "architect",
    "公共卫生": "public health",
    "市场营销": "marketing",
    "物理": "physics",
    "生物": "bio",
}


def fold(s):
    return re.sub(r"[\W_]+", " ", normalize("NFKC", s).casefold()).strip()


@lru_cache(maxsize=1)
def index():
    schools = {s["domain"]: s for s in _read("qs2027.json")}
    rows = {}
    counts = Counter()
    dates = {}
    search = []
    translations = _translated_names()
    for p in _read("masters.json"):
        if translation := translations.get(p["name"]):
            p["name_zh"] = translation
        d = p["domain"]
        school = schools[d]
        rows[p["slug"]] = p
        if p.get("archived"):
            continue
        counts[d] += 1
        if p["fetched"]:
            dates[d] = max(dates.get(d, ""), p["fetched"])
        search.append(
            (
                p,
                fold(
                    " ".join(
                        [
                            school["name"],
                            school["zh"],
                            d,
                            school["country"],
                            p["name"],
                            p.get("name_zh", ""),
                            p["degree"],
                        ]
                    )
                ),
            )
        )
    for d, s in schools.items():
        s.update(count=counts[d], fetched=dates.get(d))
    return schools, rows, search


def overview():
    schools, _, search = index()
    return {"edition": 2027, "total": len(search), "schools": list(schools.values())}


def lookup(slug):
    schools, rows, _ = index()
    p = rows.get(slug)
    if not p:
        return None
    school = schools[p["domain"]]
    return {
        **p,
        "school": school["name"],
        "school_zh": school["zh"],
        "country": school["country"],
        "field": p["name"],
        "qs_rank": school["rank"],
    }


def search(q, domain, country, offset, limit):
    schools, _, entries = index()
    terms = [(t, TERMS.get(t)) for t in fold(q).split()]
    result = []
    total = 0
    for p, text in entries:
        if domain and p["domain"] != domain:
            continue
        if country and schools[p["domain"]]["country"] != country:
            continue
        if terms and any(
            t not in text and (not alias or alias not in text) for t, alias in terms
        ):
            continue
        if offset <= total < offset + limit:
            result.append(p)
        total += 1
    return {"total": total, "items": result}
