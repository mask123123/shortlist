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


# Words that say nothing about which school or program is meant.
_GENERIC = {"university", "universitat", "universität", "université", "universite", "of", "the", "college", "institute",
            "school", "and", "in", "at", "de", "di", "technology", "business", "management", "for", "&"}
# School-name words that are also everyday or field words: "science" must not name HKUST, nor "new" NYU.
_WEAK = {"science", "sciences", "economics", "political", "engineering", "petroleum", "minerals", "new", "city",
         "state", "national", "royal", "technical", "polytechnic", "chinese", "southern", "western", "north"}
_DEGREE = {"ms", "msc", "ma", "mphil", "meng", "master", "masters", "master's", "of", "in", "and", "the", "for", "&",
           "a", "an", "with", "program", "programme", "degree"}
# Short names people text instead of the school's full name.
SCHOOL_ALIASES: dict[str, tuple[str, ...]] = {
    "cmu": ("Carnegie Mellon",), "mit": ("MIT",), "sloan": ("MIT",), "lse": ("London School of Economics",),
    "ucl": ("University College London",), "kcl": ("King's College London",), "lbs": ("London Business School",),
    "nyu": ("New York University",), "bu": ("Boston University",), "bc": ("Boston College",),
    "hku": ("University of Hong Kong",), "hkust": ("Hong Kong University of Science",),
    "cuhk": ("Chinese University of Hong Kong",), "polyu": ("Hong Kong Polytechnic",), "cityu": ("City University of Hong Kong",),
    "nus": ("National University of Singapore",), "ntu": ("Nanyang",), "ubc": ("University of British Columbia",),
    "uiuc": ("University of Illinois",), "ucla": ("UCLA", "University of California, Los Angeles"),
    "ucsd": ("UC San Diego", "University of California, San Diego"), "usc": ("University of Southern California",),
    "upenn": ("University of Pennsylvania",), "penn state": ("Pennsylvania State",),
    "penn": ("University of Pennsylvania",),
    "jhu": ("Johns Hopkins",), "gatech": ("Georgia Institute",), "georgia tech": ("Georgia Institute",),
    "uchicago": ("University of Chicago",), "umich": ("University of Michigan",), "eth": ("ETH Zurich",),
    "tum": ("Technical University of Munich",), "lmu": ("Ludwig-Maximilians",), "anu": ("Australian National",),
    "unsw": ("UNSW",), "uts": ("University of Technology Sydney",), "uq": ("University of Queensland",), "ucd": ("University College Dublin",),
    "tcd": ("Trinity College Dublin",), "ut austin": ("University of Texas at Austin",), "wustl": ("Washington University in St",),
    "caltech": ("California Institute",), "tu delft": ("Delft",), "rsm": ("Rotterdam",), "hsg": ("University of St. Gallen",),
}


def _tokens(s: str) -> list[str]:
    return re.findall(r"[a-zà-ÿ0-9']+|&", s.lower())


def _school_tokens(school: str) -> set[str]:
    core = re.sub(r"\s*\(.*?\)|,.*$", "", school)  # "Baruch College, CUNY" -> "Baruch College"
    return {w for w in _tokens(core) if w not in _GENERIC}


def _bare(school: str) -> str:
    return school[4:] if school.startswith("The ") else school


@lru_cache(maxsize=1)
def _school_index() -> tuple[dict[str, set[str]], dict[str, int]]:
    schools = {p.school: _school_tokens(p.school) for p in all_programs()}
    df: dict[str, int] = {}
    for toks in {frozenset(t) for t in schools.values()}:
        for w in toks:
            df[w] = df.get(w, 0) + 1
    return schools, df


def find_school(text: str) -> list[str]:
    """Schools the text names, best match first group only: 'Boston University' -> ['Boston University'],
    'NYU' -> every NYU entry. Empty when no school is named."""
    words = set(_tokens(text))
    low = " " + " ".join(_tokens(text)) + " "
    schools, df = _school_index()
    hits: set[str] = set()
    for alias in sorted(SCHOOL_ALIASES, key=len, reverse=True):  # "penn state" before "penn"
        if f" {alias} " in low:
            low = low.replace(f" {alias} ", " | ")
            hits |= {s for s in schools if any(_bare(s).startswith(part) for part in SCHOOL_ALIASES[alias])}
    if hits:
        return sorted(hits)
    best, best_key = [], (0.0, 0.0, 0)
    for school, toks in schools.items():
        matched = toks & words - _WEAK
        if not matched:
            continue
        generic = {w for w in _tokens(school) if w in _GENERIC and w not in {"of", "the", "and", "in", "at"}}
        key = (round(sum(1 / df[w] for w in matched), 3), round(len(matched) / len(toks), 3), len(generic & words))
        if key > best_key:
            best, best_key = [school], key
        elif key == best_key:
            best.append(school)
    # A word shared by many schools ("london", "hong") alone does not name one.
    return best if best_key[0] >= 0.5 else []


def _program_tokens(p: Program) -> set[str]:
    slug = " ".join(p.slug.split("-")[1:])  # "lse-msc-finance": "lse" names the school, not the program
    return {w for w in _tokens(f"{p.name} {slug}") if w not in _DEGREE} - set(_tokens(p.school))


@lru_cache(maxsize=1)
def _program_vocab() -> tuple[frozenset[str], frozenset[str]]:
    """All program-name words, and the common ones (in more than 1 in 12 programs: "science", "finance")."""
    df: dict[str, int] = {}
    for p in all_programs():
        for w in _program_tokens(p):
            df[w] = df.get(w, 0) + 1
    return frozenset(df), frozenset(w for w, n in df.items() if n * 12 > len(all_programs()))


def _code_words(p: Program) -> set[str]:
    """Program codes from the slug and name: 'cmu-mscf' / '(MSCF)' -> {'mscf'}."""
    slug = p.slug.split("-")[1:]
    paren = re.findall(r"\(([A-Za-z-]{3,})\)", p.name)
    return {w.lower() for w in slug + [x.replace("-", "") for x in paren] if len(w) >= 3}


def _best_program(pool: list[Program], words: set[str]) -> tuple[Program | None, int]:
    best, best_key = None, (0, 0.0)
    tie = False
    vocab, common = _program_vocab()
    for p in pool:
        toks = _program_tokens(p)
        matched = toks & words
        # One common word alone ("science") only counts if the text names no other program word:
        # "Columbia data science" must not become Columbia's MS in Computer Science.
        sure = len(matched) > 1 or matched - common or not (words & vocab) - toks
        hits = len(matched) if matched and sure else 0
        key = (hits, hits / len(toks) if toks else 0.0)
        if key > best_key:
            best, best_key, tie = p, key, False
        elif key == best_key and hits:
            tie = True
    return (None, 0) if tie else (best, best_key[0])


# Chat words that also turn up in program names or slugs ("me" in bu-ms-me): never part of a program's name.
_CHAT = {"tell", "me", "about", "more", "is", "it", "any", "good", "one", "what", "how", "which", "show", "details",
         "detail", "info", "please", "can", "you", "i", "my", "do", "does", "like", "think", "was", "that", "this",
         "those", "there", "their", "its", "to", "on", "or", "be", "are", "us", "we", "your", "they", "worth",
         "best", "better", "programs", "school", "options", "option", "apply", "applying", "want", "get", "into"}


def find_by_name(text: str) -> Program | None:
    """'tell me about Boston University MS in Business Analytics' -> bu-ms-ba. Finds the school first, then the
    program at that school; None rather than a program at another school."""
    words = set(_tokens(text)) - _DEGREE - _CHAT
    schools = find_school(text)
    if schools:
        pool = [p for p in all_programs() if p.school in schools]
        named = set().union(*(_tokens(s) for s in schools), *(a.split() for a in SCHOOL_ALIASES))
        rest = words - named
        best, hits = _best_program(pool, rest)
        if best and hits:
            return best
        # A school with one program: "tell me about Harvard" is that program, "Harvard data science" is not.
        return pool[0] if len(pool) == 1 and not rest & _program_vocab()[0] else None
    # No school named: only a program code ("MSCF") is enough, and only if one school uses it.
    codes = {w for w in words if len({p.school for p in all_programs() if w in _code_words(p)}) == 1}
    pool = [p for p in all_programs() if _code_words(p) & codes]
    return pool[0] if len(pool) == 1 else None


def programs_at(schools: list[str]) -> list[Program]:
    return [p for p in all_programs() if p.school in schools]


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
