"""Program catalog (read-only) and the matching engine.

Every fact the bot states about a program comes from here, each with its official source
link. The LLM never invents program facts.
"""
from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass
from datetime import date
from functools import lru_cache

from .config import settings
from .profile import Profile


@dataclass
class Program:
    slug: str
    school: str
    name: str
    field: str
    country: str
    city: str | None
    url: str | None
    duration_months: float | None
    avg_gpa: float | None
    avg_gre_q: float | None
    acceptance_rate: float | None
    class_size: int | None
    tuition_usd: float | None
    tuition_original: str | None
    deadlines: list[dict]
    test_policy: str | None
    english_policy: str | None
    median_salary: float | None
    mean_salary: float | None
    employed_rate: float | None

    def next_deadline(self, today: date | None = None) -> tuple[str, date] | None:
        today = today or date.today()
        upcoming = []
        for d in self.deadlines:
            try:
                when = date.fromisoformat(d.get("date", ""))
            except ValueError:
                continue
            if when >= today:
                upcoming.append((d.get("round") or "Deadline", when))
        return min(upcoming, key=lambda x: x[1]) if upcoming else None


@lru_cache(maxsize=1)
def all_programs() -> tuple[Program, ...]:
    con = sqlite3.connect(f"file:{settings.catalog_db}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    rows = con.execute(
        """
        SELECT p.*, a.avg_gpa, a.avg_gre_quant, a.acceptance_rate, a.class_size,
               ap.tuition_total_usd, ap.tuition_original, ap.deadlines, ap.gre_gmat_policy,
               ap.english_test_policy, e.median_base_salary_usd, e.mean_base_salary_usd,
               COALESCE(e.employed_6_months, e.employed_3_months, e.employed_at_graduation) AS employed
        FROM programs p
        LEFT JOIN admissions_stats a ON a.program_id = p.id
        LEFT JOIN application_info ap ON ap.program_id = p.id
        LEFT JOIN employment_stats e ON e.program_id = p.id
        """
    ).fetchall()
    con.close()
    return tuple(
        Program(
            slug=r["slug"], school=r["school"], name=r["program_name"],
            field=r["field"] or "", country=r["country"] or "", city=r["city"], url=r["official_url"],
            duration_months=r["duration_months"], avg_gpa=r["avg_gpa"], avg_gre_q=r["avg_gre_quant"],
            acceptance_rate=r["acceptance_rate"], class_size=r["class_size"],
            tuition_usd=r["tuition_total_usd"], tuition_original=r["tuition_original"],
            deadlines=json.loads(r["deadlines"] or "[]"), test_policy=r["gre_gmat_policy"],
            english_policy=r["english_test_policy"], median_salary=r["median_base_salary_usd"],
            mean_salary=r["mean_base_salary_usd"], employed_rate=r["employed"],
        )
        for r in rows
    )


def by_slug(slug: str) -> Program | None:
    return next((p for p in all_programs() if p.slug == slug), None)


def fields_covered() -> list[str]:
    return sorted({p.field for p in all_programs() if p.field})


def find_by_name(text: str) -> Program | None:
    """Best-effort lookup for 'tell me about CMU MSCF'."""
    t = text.lower()
    best, best_score = None, 0
    for p in all_programs():
        words = {w for w in (p.school + " " + p.name + " " + p.slug.replace("-", " ")).lower().split() if len(w) > 2}
        score = sum(1 for w in words if w in t)
        if score > best_score:
            best, best_score = p, score
    return best if best_score >= 2 else None


# ---- matching -----------------------------------------------------------

TIER_ORDER = {"Reach": 0, "Target": 1, "Safety": 2, "Fit unknown": 3}


def tier(profile: Profile, p: Program) -> str:
    if profile.gpa is None or p.avg_gpa is None:
        return "Fit unknown"
    gap = profile.gpa - p.avg_gpa
    if profile.gre_quant and p.avg_gre_q:
        gap += (profile.gre_quant - p.avg_gre_q) * 0.03
    if (p.acceptance_rate is not None and p.acceptance_rate < 0.10) or gap < -0.15:
        return "Reach"
    return "Safety" if gap >= 0.15 else "Target"


def candidates(profile: Profile) -> list[Program]:
    out = []
    for p in all_programs():
        if profile.target_field and p.field != profile.target_field:
            continue
        if profile.countries and p.country not in profile.countries:
            continue
        if profile.budget_usd and p.tuition_usd and p.tuition_usd > profile.budget_usd * 1.1:
            continue
        out.append(p)
    return out


def shortlist(profile: Profile, k: int = 5, exclude: set[str] | None = None) -> list[tuple[Program, str]]:
    """A balanced list: reach, target and safety, closest deadlines first within each tier."""
    exclude = exclude or set()
    pool = [(p, tier(profile, p)) for p in candidates(profile) if p.slug not in exclude]
    far = date(2100, 1, 1)
    pool.sort(key=lambda x: (TIER_ORDER[x[1]], (x[0].next_deadline() or ("", far))[1]))
    quota = {"Reach": 2, "Target": 2, "Safety": 1, "Fit unknown": k}
    picked: list[tuple[Program, str]] = []
    for item in pool:
        if quota[item[1]] > 0 and len(picked) < k:
            picked.append(item)
            quota[item[1]] -= 1
    for item in pool:  # top up if a tier was empty
        if len(picked) >= k:
            break
        if item not in picked:
            picked.append(item)
    return sorted(picked, key=lambda x: TIER_ORDER[x[1]])
