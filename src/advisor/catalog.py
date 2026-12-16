"""Program catalog (read-only) and the matching engine.

Every fact the bot states about a program comes from here, each with its official source
link. The LLM never invents program facts.
"""
from __future__ import annotations

import json
import re
import sqlite3
from contextlib import closing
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
    requirements: str | None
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
               ap.tuition_total_usd, ap.tuition_original, ap.deadlines, ap.gre_gmat_policy, ap.prerequisites,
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
            acceptance_rate=_share(r["acceptance_rate"]), class_size=r["class_size"],
            tuition_usd=r["tuition_total_usd"], tuition_original=r["tuition_original"],
            deadlines=json.loads(r["deadlines"] or "[]"), test_policy=r["gre_gmat_policy"],
            requirements=r["prerequisites"],
            english_policy=r["english_test_policy"], median_salary=r["median_base_salary_usd"],
            mean_salary=r["mean_base_salary_usd"], employed_rate=_share(r["employed"]),
        )
        for r in rows
    )


def _share(value: float | None) -> float | None:
    """Rates are fractions; some pages were recorded as percentages (96.0 means 96%)."""
    return value / 100 if value is not None and value > 1 else value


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

# Typical admitted GPA (4.0 scale) by school selectivity, used only when a program publishes no class
# average. These are advisor estimates and are always shown to the user as estimates (≈).
SELECTIVITY: dict[float, tuple[str, ...]] = {
    3.8: ("Massachusetts Institute", "Stanford", "Princeton", "Harvard", "Carnegie Mellon", "Oxford",
          "Cambridge", "Imperial", "London School of Economics", "UC Berkeley", "Columbia", "University of Chicago",
          "ETH", "Cornell"),
    3.6: ("University College London", "King's College", "Edinburgh", "Warwick", "Manchester", "New York University",
          "University of Pennsylvania", "Johns Hopkins", "Northwestern", "Brown", "Rice", "UCLA", "UC San Diego",
          "University of Michigan", "Georgia Institute", "Illinois Urbana", "University of Washington",
          "Southern California", "Toronto", "British Columbia", "University of Hong Kong", "Hong Kong University of",
          "Chinese University of Hong Kong", "National University of Singapore", "Baruch", "Boston University"),
}
DEFAULT_SELECTIVITY = 3.4

# Published minimum -> GPA of a typical admit (admits sit above the bar; a First is already the top).
_REQ_PATTERNS = [
    (re.compile(r"(?i)(?<!2:1 or )(?<!2:1 or a )first[- ]class"), 3.8),
    (re.compile(r"(?i)\b2[:.]1\b|upper second"), 3.55),
    (re.compile(r"(?i)\b2[:.]2\b|lower second|second[- ]class honours|2nd class honours"), 3.25),
]
_GPA_REQ = re.compile(r"(?i)gpa(?: of)?\s*(?:of\s*)?([23]\.\d)")


def requirement_gpa(p: Program) -> float | None:
    """Typical-admit GPA implied by the published entry requirement, if it states one."""
    text = p.requirements or ""
    if m := _GPA_REQ.search(text):
        return min(float(m.group(1)) + 0.25, 3.9)
    for pat, g in _REQ_PATTERNS:  # ordered high -> low; "2:1 or First" counts as a 2:1 bar
        if pat.search(text):
            return g
    return None


def typical_gpa(p: Program) -> tuple[float, str]:
    """(GPA of a typical admit, basis). Basis: 'published' | 'entry requirement' | 'school selectivity'."""
    if p.avg_gpa is not None:
        return p.avg_gpa, "published"
    prior = next((g for g, names in SELECTIVITY.items() if any(n in p.school for n in names)), DEFAULT_SELECTIVITY)
    if (req := requirement_gpa(p)) is not None:
        return max(req, prior), "entry requirement"
    return prior, "school selectivity"


def tier(profile: Profile, p: Program) -> str:
    if profile.gpa is None:
        return "Fit unknown"
    typical, _ = typical_gpa(p)
    gap = profile.gpa - typical
    if profile.gre_quant and p.avg_gre_q:
        gap += (profile.gre_quant - p.avg_gre_q) * 0.03
    if (p.acceptance_rate is not None and p.acceptance_rate < 0.10) or gap < -0.15:
        return "Reach"
    return "Safety" if gap >= 0.15 else "Target"


def is_estimate(p: Program) -> bool:
    return p.avg_gpa is None


# EUR reference snapshot, for tuition estimates only.
# https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html
FX_DATE = "2026-12-14"
RATES = {"EUR": 1, "USD": 1.0754, "HKD": 8.4236, "SGD": 1.3968, "CNY": 7.1966,
         "GBP": 0.83538, "CAD": 1.5507, "AUD": 1.6583}


def to_usd(amount: float, currency: str) -> float:
    return amount * (RATES["USD"] / RATES[currency])


def tuition_usd(p: Program, fees: dict | None) -> float | None:
    if fees and p.slug in fees:
        return to_usd(*fees[p.slug])
    return p.tuition_usd


_FEE = re.compile(r"(HK\$|S\$|A\$|C\$|US\$|(?:AUD|CAD|SGD|HKD|USD|GBP|EUR|CNY|RMB)\s*\$?|£|€|¥|\$)\s*(\d[\d,]*(?:\.\d+)?)")
_SYMBOL = {"HK$": "HKD", "S$": "SGD", "A$": "AUD", "C$": "CAD", "US$": "USD", "£": "GBP", "€": "EUR",
           "¥": "CNY", "RMB": "CNY"}
_DOLLAR = {"USA": "USD", "Australia": "AUD", "Canada": "CAD", "Singapore": "SGD", "Hong Kong": "HKD"}


def fee_floor_usd(p: Program) -> float | None:
    """The smallest fee the official page states, in USD. The full tuition can only be higher,
    so a floor above the budget means the program is over budget even without a published total."""
    amounts = []
    for symbol, number in _FEE.findall(p.tuition_original or ""):
        code = symbol.replace("$", "").strip() or symbol
        currency = _SYMBOL.get(symbol) or _SYMBOL.get(code) or (code if code in RATES else _DOLLAR.get(p.country))
        value = float(number.replace(",", ""))
        if currency in RATES and value >= 100:
            amounts.append(to_usd(value, currency))
    return min(amounts) if amounts else None


def candidates(profile: Profile, fees: dict | None = None) -> list[Program]:
    targets = profile.target_fields or ([profile.target_field] if profile.target_field else [])
    out = []
    for p in all_programs():
        if targets and p.field not in targets:
            continue
        if profile.countries and p.country not in profile.countries:
            continue
        cost = tuition_usd(p, fees)
        if profile.budget_usd is not None and (cost if cost is not None else fee_floor_usd(p) or 0) > profile.budget_usd:
            continue
        out.append(p)
    return out


def shortlist(profile: Profile, k: int = 5, exclude: set[str] | None = None,
              fees: dict | None = None) -> list[tuple[Program, str]]:
    """A balanced list: reach, target and safety, closest deadlines first within each tier."""
    exclude = exclude or set()
    pool = [(p, tier(profile, p)) for p in candidates(profile, fees) if p.slug not in exclude]
    far = date(2100, 1, 1)
    pool.sort(key=lambda x: (TIER_ORDER[x[1]], (x[0].next_deadline() or ("", far))[1]))
    # Unknown totals can only fill remaining slots, never displace a known fit.
    unpriced = []
    if profile.budget_usd is not None:
        unpriced = [item for item in pool if tuition_usd(item[0], fees) is None]
        pool = [item for item in pool if tuition_usd(item[0], fees) is not None]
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
    return sorted(picked, key=lambda x: TIER_ORDER[x[1]]) + unpriced[:k - len(picked)]


@dataclass(frozen=True)
class Curriculum:
    credits: str | None
    structure: str | None
    core: tuple[str, ...]
    electives: tuple[str, ...]
    capstone: tuple[str, ...]
    source_url: str


@lru_cache(maxsize=1)
def _curricula() -> dict[str, Curriculum]:
    """Course lists taken from each program's official curriculum page (only rows with a source)."""
    with closing(sqlite3.connect(f"file:{settings.catalog_db}?mode=ro", uri=True)) as con:
        rows = con.execute("""
            SELECT p.slug, c.total_credits, c.structure, c.courses, c.source_url
            FROM curriculum c JOIN programs p ON p.id = c.program_id
            WHERE c.source_url IS NOT NULL AND c.source_url != ''
        """).fetchall()
    out = {}
    for slug, credits, structure, courses, url in rows:
        items = [c for c in json.loads(courses or "[]") if (c.get("name") or "").strip()]
        def names(kind):
            return tuple(c["name"].strip() for c in items if c.get("type") == kind)
        core = names("core") or tuple(c["name"].strip() for c in items if c.get("type") not in {"elective", "capstone"})
        out[slug] = Curriculum((credits or "").strip() or None, (structure or "").strip() or None,
                               core, names("elective"), names("capstone"), url)
    return out


def curriculum(slug: str) -> Curriculum | None:
    c = _curricula().get(slug)
    return c if c and (c.credits or c.structure or c.core or c.electives or c.capstone) else None


@lru_cache(maxsize=1)
def _program_sources() -> dict[str, dict]:
    """Keep the workspace's supporting evidence separate from the text advisor."""
    with closing(sqlite3.connect(f"file:{settings.catalog_db}?mode=ro", uri=True)) as con:
        con.row_factory = sqlite3.Row
        rows = con.execute("""
            SELECT p.slug, a.application_cycle AS cycle, a.source_url AS fees_url,
                   a.retrieved_at AS fees_date, c.courses, c.source_url AS courses_url,
                   c.retrieved_at AS courses_date
            FROM programs p
            LEFT JOIN application_info a ON a.program_id = p.id
            LEFT JOIN curriculum c ON c.program_id = p.id
        """).fetchall()
    sources = {}
    for row in rows:
        info = dict(row)
        courses = json.loads(info["courses"] or "[]") if info["courses_url"] else []
        info["courses"] = [c["name"] for c in courses if c.get("name")]
        sources[row["slug"]] = info
    return sources


def workspace_matches(profile: Profile, fields: list[str]) -> list[dict]:
    sources = _program_sources()
    matches = []
    for p in candidates(profile):
        if fields and p.field not in fields:
            continue
        # The web filter is a hard cap, unlike the advisor's flexible budget.
        if profile.budget_usd and p.tuition_usd and p.tuition_usd > profile.budget_usd:
            continue
        source = sources[p.slug]
        deadline = p.next_deadline()
        matches.append({
            **source, "school": p.school, "name": p.name, "field": p.field, "country": p.country,
            "typical_gpa": typical_gpa(p)[0], "selective": p.acceptance_rate is not None and p.acceptance_rate < 0.10,
            "url": p.url, "fit": tier(profile, p), "months": p.duration_months,
            "tuition": p.tuition_usd if source["fees_url"] else None,
            "deadline": deadline[1] if deadline and source["fees_url"] else None,
        })
    # Prefer records with course evidence and upcoming dates for the drafting demo.
    return sorted(matches, key=lambda m: (not m["courses"], not m["deadline"],
                                         m["tuition"] is None, -len(m["courses"])))
