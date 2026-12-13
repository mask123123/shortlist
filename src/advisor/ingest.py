"""Program ingestion: official page -> verified, structured catalog entry.

    # 1. check every URL in a list opens (free, no LLM)
    uv run python -m advisor.ingest check data/lists/computer_science.csv
    # 2. extract with the LLM and write a seed file the loader picks up
    uv run python -m advisor.ingest extract data/lists/computer_science.csv --out data/seed_cs.json
    uv run python data/load_seed.py

The same `ingest_one()` powers live lookups when a user asks about a program we don't have yet.
Cost control: pages are cached on disk, text is trimmed to the parts about admissions/cost,
and each program is one LLM call.
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import hashlib
import json
import re
import sys
from datetime import date
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse

import httpx

from . import llm
from .config import ROOT, settings

CACHE = ROOT / "var" / "pages"
UA = "Mozilla/5.0 (compatible; ShortlistBot/0.1; admissions data from official pages)"
MAX_CHARS = 14000          # text sent to the LLM per program
SUBPAGES = 3               # extra same-site pages to read (admissions, tuition, deadlines)
SUBPAGE_HINTS = ("admission", "apply", "application", "deadline", "tuition", "cost", "fees", "funding",
                 "requirement", "class-profile", "profile", "career", "outcome", "employment")
RELEVANT = re.compile(r"deadline|tuition|fee|cost|gpa|gre|gmat|toefl|ielts|duolingo|class|cohort|"
                      r"admit|acceptance|salary|employ|month|semester|credit|prerequisite|round|\$|£|€|hk\$", re.I)
# Curriculum: course titles match no keyword, so whole curriculum pages and the lines after a
# curriculum heading are kept instead.
CURRICULUM_PAGES = 2       # extra same-site pages to read for the course list
CURRICULUM_HINTS = ("curriculum", "courses", "course-structure", "modules", "programme-structure",
                    "program-structure", "structure", "degree-requirements", "requirements-for-the-degree",
                    "what-you-will-study", "what-you-will-learn", "syllabus", "academics")
CURRICULUM_HEAD = re.compile(r"curriculum|courses|modules|programme structure|program structure|course structure|"
                             r"degree requirements|what you will (study|learn)|syllabus", re.I)
CURRICULUM_LINES = 80      # lines kept after a curriculum heading on a non-curriculum page
CURRICULUM_CHARS = 7000    # of the MAX_CHARS budget

# Rough conversion for comparing budgets only; the original text is always kept and shown.
USD_PER = {"USD": 1.0, "GBP": 1.27, "EUR": 1.08, "HKD": 0.128, "CAD": 0.73, "CHF": 1.13,
           "AUD": 0.66, "SGD": 0.74}

DOMESTIC_FEE = re.compile(r"domestic|uk/ireland|uk applicants|\bhome\b|\blocal\b|in-state|onshore|non visa", re.I)
INTERNATIONAL_FEE = re.compile(r"international|overseas|non-resident|outside the eu|out-of-state|all other|non-local", re.I)

EXTRACT_PROMPT = """You extract facts about ONE master's program from text copied from its official website.
Use ONLY the text. If a value is not stated, use null. Never guess. Dates as YYYY-MM-DD.
Deadlines: only the application deadlines for admission to THIS master's program; ignore scholarship,
fellowship, funding, PhD and undergraduate deadlines. Tuition: only an explicit fee amount for this program, the international (overseas) student fee if they differ;
ignore scholarship amounts and vague phrases like "see the fees breakdown".
Return JSON:
{
 "is_program_page": bool,               // false ONLY if none of the text is about this program
 "duration_months": number|null,
 "stem_designated": bool|null,
 "application": {
   "application_cycle": str|null,       // e.g. "Fall 2027 entry"
   "deadlines": [{"round": str, "date": "YYYY-MM-DD"}],   // only for the upcoming cycle, international if they differ
   "tuition_amount": number|null,       // TOTAL program tuition if stated; else per-year x years if clear; else null
   "tuition_currency": "USD"|"GBP"|"EUR"|"HKD"|"CAD"|"CHF"|"AUD"|"SGD"|null,
   "tuition_original": str|null,        // the exact phrase, e.g. "£38,700 (overseas)"
   "gre_gmat_policy": str|null,         // short: "GRE required" / "GRE optional" / "not accepted"
   "english_test_policy": str|null,     // short: "TOEFL 100 / IELTS 7.0"
   "prerequisites": str|null,           // short
   "application_fee_usd": number|null
 },
 "admissions": {"class_size": int|null, "avg_gpa": number|null, "acceptance_rate": number|null},
 "employment": {"employed_6_months": number|null, "median_base_salary_usd": number|null, "top_employers": str|null},
 "curriculum": {
   "total_credits": str|null,           // as written, e.g. "30 units" / "180 credits"
   "structure": str|null,               // one short sentence: core / electives / capstone or thesis
   "courses": [{"name": str, "type": "core"|"elective"|"capstone"|null}]   // only course/module titles
                                        // named in the text for THIS master's program, at most 30, cores first
 },
 "evidence": {"deadlines": str|null, "tuition": str|null}   // short quotes from the text that support these
}
Program: """


# ---- fetching -----------------------------------------------------------

class _Text(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "nav", "footer", "header", "form"}

    def __init__(self):
        super().__init__()
        self.parts: list[str] = []
        self.links: list[tuple[str, str]] = []
        self._skip = 0
        self._href: str | None = None

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self._skip += 1
        if tag == "a":
            self._href = dict(attrs).get("href")
        if tag in {"p", "li", "tr", "h1", "h2", "h3", "h4", "br", "div", "td"}:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self._skip:
            self._skip -= 1
        if tag == "a":
            self._href = None

    def handle_data(self, data):
        if self._href:
            self.links.append((self._href, data.strip()))
        if not self._skip and data.strip():
            self.parts.append(data.strip() + " ")

    def text(self) -> str:
        t = "".join(self.parts)
        return re.sub(r"\n\s*\n+", "\n", re.sub(r"[ \t]+", " ", t)).strip()


def _cache_path(url: str) -> Path:
    return CACHE / (hashlib.sha1(url.encode()).hexdigest()[:16] + ".json")


async def fetch(client: httpx.AsyncClient, url: str) -> dict:
    """{'url','status','text','links'}; cached on disk so reruns cost nothing."""
    cp = _cache_path(url)
    if cp.exists():
        return json.loads(cp.read_text())
    try:
        r = await client.get(url)
        status, final = r.status_code, str(r.url)
        html = r.text if "html" in r.headers.get("content-type", "") else ""
    except httpx.HTTPError as exc:
        status, final, html = 0, url, ""
        print(f"  ! {url}: {type(exc).__name__}", file=sys.stderr)
    p = _Text()
    try:
        p.feed(html)
    except Exception:
        pass
    out = {"url": final, "status": status, "text": p.text(),
           "links": [(urljoin(final, h), t) for h, t in p.links if h and not h.startswith(("mailto:", "tel:", "#"))]}
    if status == 200:
        CACHE.mkdir(parents=True, exist_ok=True)
        cp.write_text(json.dumps(out))
    return out


SUBPAGE_AVOID = ("bachelor", "undergrad", "/bs", "bs-", "phd", "doctoral", "faculty", "careers-work", "jobs",
                 "news", "event", "alumni", "staff", "research", "people", "login", "donate")
MASTERS_HINTS = ("master", "/ms", "ms-", "msc", "meng", "mcs", "graduate", "postgraduate", "taught")


def _subpage_links(page: dict, limit: int = SUBPAGES, hints: tuple[str, ...] = SUBPAGE_HINTS,
                   skip: set[str] = frozenset()) -> list[str]:
    """Same-site links most likely to hold this master's program's admissions, cost and deadline info
    (or, with CURRICULUM_HINTS, its course list)."""
    host = urlparse(page["url"]).netloc
    seen, scored = {page["url"].rstrip("/"), *skip}, []
    for href, label in page["links"]:
        u = href.split("#")[0].rstrip("/")
        if urlparse(u).netloc != host or u in seen:
            continue
        seen.add(u)
        key = (u + " " + label).lower()
        if any(a in key for a in SUBPAGE_AVOID):
            continue
        hits = sum(h in key for h in hints)
        score = hits + 2 * sum(h in key for h in MASTERS_HINTS)
        if score and (hits or hints is SUBPAGE_HINTS):  # a course-list page must look like one
            scored.append((score, u))
    return [u for _, u in sorted(scored, key=lambda x: -x[0])[:limit]]


def _curriculum_lines(page: dict) -> list[str]:
    """Course titles: every short line of a curriculum page, else the lines after a curriculum heading."""
    lines = [l for l in page["text"].split("\n") if 2 < len(l) < 200]
    if page.get("curriculum"):
        return lines
    out, left = [], 0
    for l in lines:
        if len(l) < 80 and CURRICULUM_HEAD.search(l):
            left = CURRICULUM_LINES
        if left:
            out.append(l)
            left -= 1
    return out


GENERIC_SEGMENTS = {"home.php", "index.html", "index.php", "overview", "diploma_omschrijving", "about", "programme", "program"}


def _same_program(main_url: str, url: str) -> bool:
    """A curriculum page belongs to this program if it sits under the program page or names its slug/code."""
    path = urlparse(main_url).path.rstrip("/")
    segs = [x for x in path.split("/") if x and x.lower() not in GENERIC_SEGMENTS]
    sub = urlparse(url).path
    return not segs or sub.startswith(path) or segs[-1] in sub


def _own_text(text: str, main_url: str) -> str:
    """Drop curriculum chunks taken from another program's page (e.g. a school-wide course index)."""
    parts = re.split(r"\n\n(?=\[)", text)
    keep = [x for x in parts if not (m := re.match(r"\[curriculum · (\S+)\]", x)) or _same_program(main_url, m.group(1))]
    return "\n\n".join(keep)


def relevant_text(pages: list[dict], max_chars: int = MAX_CHARS) -> str:
    """Keep lines that mention deadlines, costs, tests, stats (most of a page is marketing),
    then the curriculum lines in their own budget so course lists can't crowd out deadlines."""
    chunks, courses = [], []
    for p in pages:
        lines = [l for l in p["text"].split("\n") if RELEVANT.search(l) and len(l) < 600]
        if lines and not p.get("curriculum"):
            chunks.append(f"[{p['url']}]\n" + "\n".join(lines))
        if cl := _curriculum_lines(p):
            courses.append(f"[curriculum · {p['url']}]\n" + "\n".join(cl))
    cur = "\n\n".join(courses)[:CURRICULUM_CHARS]
    return ("\n\n".join(chunks)[:max_chars - len(cur)] + ("\n\n" + cur if cur else "")).strip()


# ---- extraction + validation -------------------------------------------

def _valid_date(s: str | None) -> bool:
    try:
        d = date.fromisoformat(s or "")
    except ValueError:
        return False
    return date(2025, 6, 1) <= d <= date(2028, 12, 31)


def _norm(s: str) -> str:
    return re.sub(r"\W+", " ", s.lower()).strip()


def _courses(cur: dict, source_text: str) -> list[dict]:
    """Course titles the page really names: anything not found in the source text is dropped."""
    page, out, seen = _norm(source_text), [], set()
    for c in cur.get("courses") or []:
        name = (c.get("name") or "").strip() if isinstance(c, dict) else ""
        key = _norm(name)
        if not 3 <= len(name) <= 120 or key in seen or (source_text and key not in page):
            continue
        seen.add(key)
        out.append({"name": name, "type": c.get("type") if c.get("type") in ("core", "elective", "capstone") else None})
    return out[:30]


def _home_only(label: str) -> bool:
    """True when a fee or deadline is labelled for home/domestic students and not for international ones."""
    return bool(DOMESTIC_FEE.search(label)) and not INTERNATIONAL_FEE.search(label)


def _context(text: str, fee: str) -> str:
    """The two lines above the fee amount in the page text, where labels like 'Fees (UK/Ireland)' sit."""
    m = re.search(r"\d[\d,.]{3,}", fee)
    lines = text.split("\n")
    i = next((i for i, l in enumerate(lines) if m and m.group(0) in l), None)
    return " ".join(lines[max(0, i - 2):i + 1]) if i is not None else ""


def to_seed(row: dict, data: dict, source_url: str, source_text: str = "") -> dict:
    """LLM JSON -> the seed format load_seed.py understands, with sanity checks.
    With source_text, course titles are kept only if they appear in it."""
    app = data.get("application") or {}
    amount, cur = app.get("tuition_amount"), app.get("tuition_currency")
    usd = round(amount * USD_PER[cur]) if isinstance(amount, (int, float)) and cur in USD_PER else None
    fee = app.get("tuition_original")
    if fee and _home_only(fee + " " + _context(source_text, fee)):
        usd = fee = None  # a home-student fee; our students are international
    if usd is not None and not (3_000 <= usd <= 250_000):
        usd = None  # implausible: probably a per-credit or per-term figure
    adm = data.get("admissions") or {}
    gpa = adm.get("avg_gpa")
    emp = data.get("employment") or {}
    cur = data.get("curriculum") or {}
    seed = {
        "slug": row["slug"], "school": row["school"], "program_name": row["program_name"],
        "degree": row.get("degree") or None, "field": row["field"], "country": row["country"],
        "city": row.get("city") or None, "official_url": row["url"], "retrieved_at": date.today().isoformat(),
        "duration_months": data.get("duration_months"),
        "stem_designated": {True: 1, False: 0}.get(data.get("stem_designated")),
        "application": {
            "application_cycle": app.get("application_cycle"),
            "deadlines": [d for d in app.get("deadlines") or []
                          if _valid_date(d.get("date")) and not _home_only(str(d.get("round") or ""))],
            "tuition_total_usd": usd, "tuition_original": fee,
            "gre_gmat_policy": app.get("gre_gmat_policy"), "english_test_policy": app.get("english_test_policy"),
            "prerequisites": app.get("prerequisites"), "application_fee_usd": app.get("application_fee_usd"),
            "source_url": source_url,
            "notes": "Auto-extracted from the official site; evidence: " + json.dumps(data.get("evidence") or {}),
        },
        "admissions": {
            "class_size": adm.get("class_size"),
            "avg_gpa": gpa if isinstance(gpa, (int, float)) and 2.0 <= gpa <= 4.0 else None,
            "acceptance_rate": adm.get("acceptance_rate"), "source_url": source_url,
        },
        "employment": {
            "employed_6_months": emp.get("employed_6_months"),
            "median_base_salary_usd": emp.get("median_base_salary_usd"),
            "top_employers": emp.get("top_employers"), "source_url": source_url,
        },
        "curriculum": {
            "total_credits": cur.get("total_credits"), "structure": cur.get("structure"),
            "courses": _courses(cur, source_text) or None, "source_url": source_url,
        },
    }
    for k in ("admissions", "employment", "curriculum"):  # drop sections with nothing in them
        if all(v is None for kk, v in seed[k].items() if kk != "source_url"):
            del seed[k]
    return seed


def _label(row: dict) -> str:
    return f"{row['school']} — {row['program_name']} ({row['country']})"


async def gather_text(row: dict, client: httpx.AsyncClient) -> tuple[str, str] | None:
    """(final main-page URL, relevant text from it and its subpages), or None if unusable."""
    main = await fetch(client, row["url"])
    if main["status"] != 200:
        return None
    course = [u for u in _subpage_links(main, CURRICULUM_PAGES, CURRICULUM_HINTS) if _same_program(main["url"], u)]
    info = _subpage_links(main, skip=set(course))
    fetched = await asyncio.gather(*(fetch(client, u) for u in info + course))
    pages = [main] + [{**p, "curriculum": u in course} for u, p in zip(info + course, fetched) if p["status"] == 200]
    text = relevant_text(pages)
    return (main["url"], text) if text else None


def accept(row: dict, data: dict, source_url: str, text: str) -> dict | None:
    """Extracted JSON -> validated seed, or None if it isn't about this program."""
    seed = to_seed(row, data, source_url, text)
    app = seed["application"]
    if not data.get("is_program_page", True) and not (app["deadlines"] or app["tuition_total_usd"]):
        return None
    return seed


async def ingest_one(row: dict, client: httpx.AsyncClient) -> dict | None:
    got = await gather_text(row, client)
    if not got:
        return None
    url, text = got
    data = await llm.chat_json(EXTRACT_PROMPT + _label(row), [{"role": "user", "content": text}],
                               max_tokens=2000, model=settings.ingest_model, timeout=90)
    return accept(row, data, url, text) if data else None


# ---- CLI ----------------------------------------------------------------

def read_list(path: Path) -> list[dict]:
    with path.open() as f:
        return [r for r in csv.DictReader(f) if r.get("url") and not r["slug"].startswith("#")]


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(headers={"User-Agent": UA}, follow_redirects=True, timeout=20,
                             limits=httpx.Limits(max_connections=6))


async def cmd_check(path: Path) -> None:
    rows = read_list(path)
    async with _client() as c:
        pages = await asyncio.gather(*(fetch(c, r["url"]) for r in rows))
    bad = 0
    for r, p in zip(rows, pages):
        ok = p["status"] == 200 and len(p["text"]) > 500
        bad += not ok
        print(f"{'OK ' if ok else 'BAD'} {p['status']:>3} {len(p['text']):>6}ch  {r['slug']:<28} {p['url']}")
    print(f"\n{len(rows) - bad}/{len(rows)} pages usable")


async def cmd_extract(path: Path, out: Path, limit: int | None) -> None:
    if not settings.llm_enabled:
        sys.exit("Set LLM_API_KEY and LLM_MODEL in .env first.")
    rows = read_list(path)[:limit]
    existing = {s["slug"]: s for s in json.loads(out.read_text())} if out.exists() else {}
    sem = asyncio.Semaphore(4)

    async def one(r):
        async with sem:
            if r["slug"] in existing:
                return existing[r["slug"]]
            seed = await ingest_one(r, c)
            print(("ok   " if seed else "FAIL ") + r["slug"])
            return seed

    async with _client() as c:
        seeds = [s for s in await asyncio.gather(*(one(r) for r in rows)) if s]
    # one compact program per line: small on disk, still easy to review and diff
    out.write_text("[\n" + ",\n".join(json.dumps(s, ensure_ascii=False, separators=(",", ":")) for s in seeds) + "\n]\n")
    with_dl = sum(1 for s in seeds if s["application"]["deadlines"])
    with_fee = sum(1 for s in seeds if s["application"]["tuition_total_usd"])
    with_courses = sum(1 for s in seeds if (s.get("curriculum") or {}).get("courses"))
    print(f"\nwrote {len(seeds)}/{len(rows)} to {out} · {with_dl} with deadlines · {with_fee} with tuition"
          f" · {with_courses} with courses")


# Offline mode: `prepare` writes each program's page text to var/extract/<list>/<slug>.txt; any extractor
# (a person, or an agent following EXTRACT_PROMPT) writes <slug>.json next to it; `assemble` validates
# those answers exactly like `extract` does and writes the seed file. No LLM API calls.
EXTRACT_DIR = ROOT / "var" / "extract"


async def cmd_prepare(path: Path) -> None:
    d = EXTRACT_DIR / path.stem
    d.mkdir(parents=True, exist_ok=True)
    (EXTRACT_DIR / "PROMPT.txt").write_text(EXTRACT_PROMPT + "<the label on the first line of the .txt>\n")
    rows = read_list(path)
    sem = asyncio.Semaphore(4)

    async def one(r):
        async with sem:
            got = await gather_text(r, c)
        if got:
            (d / f"{r['slug']}.txt").write_text(f"{_label(r)}\nSOURCE {got[0]}\n\n{got[1]}")
        return bool(got)

    async with _client() as c:
        ok = await asyncio.gather(*(one(r) for r in rows))
    print(f"{sum(ok)}/{len(rows)} programs have text in {d}")


def cmd_assemble(path: Path, out: Path) -> None:
    d = EXTRACT_DIR / path.stem
    seeds, missing = [], []
    for r in read_list(path):
        txt, ans = d / f"{r['slug']}.txt", d / f"{r['slug']}.json"
        if not (txt.exists() and ans.exists()):
            missing.append(r["slug"])
            continue
        _, src, _, text = txt.read_text().split("\n", 3)
        src = src.removeprefix("SOURCE ")
        seed = accept(r, json.loads(ans.read_text()), src, _own_text(text, src))
        if seed:
            seed["application"]["notes"] = seed["application"]["notes"].replace(
                "Auto-extracted from the official site", "Extracted offline from the official site")
            seeds.append(seed)
    out.write_text("[\n" + ",\n".join(json.dumps(s, ensure_ascii=False, separators=(",", ":")) for s in seeds) + "\n]\n")
    print(f"wrote {len(seeds)} to {out} · {len(missing)} without an answer")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("command", choices=["check", "extract", "prepare", "assemble"])
    ap.add_argument("list", type=Path)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--limit", type=int)
    a = ap.parse_args()
    if a.command == "check":
        asyncio.run(cmd_check(a.list))
    elif a.command == "prepare":
        asyncio.run(cmd_prepare(a.list))
    elif a.command == "assemble":
        cmd_assemble(a.list, a.out or ROOT / "data" / f"seed_{a.list.stem}.json")
    else:
        asyncio.run(cmd_extract(a.list, a.out or ROOT / "data" / f"seed_{a.list.stem}.json", a.limit))


if __name__ == "__main__":
    main()
