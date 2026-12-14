"""Optional, read-only, rate-limited audit of catalog pages. Never promotes a field automatically."""

from __future__ import annotations

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request
from urllib.robotparser import RobotFileParser

ROOT = Path(__file__).parent
AGENT = "ShortlistCatalog"
DOMAINS = (
    "hkust.edu.hk",
    "hku.hk",
    "hkbu.edu.hk",
    "cuhk.edu.hk",
    "cityu.edu.hk",
    "polyu.edu.hk",
    "nus.edu.sg",
    "ntu.edu.sg",
)
EXTRAS = {
    "cu-req": "https://www.gs.cuhk.edu.hk/admissions/requirements",
    "ust-ba": "https://prog-crs.hkust.edu.hk/pgprog/2027-28/msc-ba",
    "hku-req": "https://portal.hku.hk/tpg-admissions/applying/admission-requirements",
    **{
        "nus-gen-" + code: "https://www.comp.nus.edu.sg/programmes/pg/mcomp-gen/" + code + "/"
        for code in ("application", "fees", "admissions")
    },
    "cityu-ai-admissions": "https://www.cs.cityu.edu.hk/en/academic-programmes/msc-artificial-intelligence/admissions",
    "cityu-cs-admissions": "https://www.cs.cityu.edu.hk/en/academic-programmes/msc-computer-science/admissions",
    "cityu-ai-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-computing/department-of-computer-science/p75",
    "cityu-bme-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-biomedicine/department-of-biomedical-engineering/p69",
    "cityu-cie-admissions": "https://www.ee.cityu.edu.hk/en/prospective_students/graduate_admission/mscie_admission",
    "cityu-cie-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-engineering/department-of-electrical-engineering/p59",
    "cityu-civil-infra-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-engineering/department-of-architecture-and-civil-engineering/p60",
    "cityu-cs-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-computing/department-of-computer-science/p53",
    "cityu-ds-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-computing/department-of-data-science/p70",
    "cityu-eee-admissions": "https://www.ee.cityu.edu.hk/en/prospective_students/graduate_admission/mseee_admission",
    "cityu-eee-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-engineering/department-of-electrical-engineering/p54",
    "cityu-engmgmt-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-engineering/department-of-systems-engineering/p56",
    "cityu-matsci-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-engineering/department-of-materials-science-and-engineering/p58",
    "cityu-mech-eng-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-engineering/department-of-mechanical-engineering/p66",
    "cityu-msfms-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-science/department-of-mathematics/p68",
    "cityu-physics-entry": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-science/department-of-physics/p50",
    "cityu-fees": "https://www.cb.cityu.edu.hk/en/masters/admissions/tuition-fees-scholarship",
    "cityu-finance": "https://www.cb.cityu.edu.hk/masters/our-programmes/department-of-economics-and-finance/msc-finance",
    "cityu-bda": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-business/college-of-business/p84",
    "cityu-pacg": "https://www.cb.cityu.edu.hk/en/pg/programme/program-list/2027/college-of-business/department-of-accountancy/p10",
    "cityu-international": "https://www.cb.cityu.edu.hk/en/masters/our-programmes/department-of-accountancy/ma-international-accounting",
    "cityu-ma-admissions": "https://www.cb.cityu.edu.hk/en/mgt/programmes/ma-global-business-management/admission",
    **{
        "ust-" + code: "https://prog-crs.hkust.edu.hk/pgprog/2027-28/msc-" + code
        for code in (
            "mafm",
            "econ",
            "mark",
            "go",
            "ism",
            "ai",
            "bdt",
            "it",
            "mech",
            "mate",
            "eleg",
            "cee",
        )
    },
    "ism-schedule": "https://mscism.hkust.edu.hk/admissions/application-schedule-procedures",
    "cu-fintech": "https://www.gs.cuhk.edu.hk/programmes/engineering/msc-financial-technology",
    "cu-rms": "https://www.gs.cuhk.edu.hk/programmes/science/msc-risk-management-science-and-data-analytics",
    **{
        "ntu-"
        + code: "https://www.ntu.edu.sg/business/admissions/graduate-studies/msc-"
        + code
        + "/admissions"
        for code in ("financial-engineering", "accountancy", "marketing-science")
    },
    "hku-business-home": "https://masters.hkubs.hku.hk/",
    "ntu-ba-admissions": "https://www.ntu.edu.sg/business/admissions/graduate-studies/msc-business-analytics/admissions",
    "polyu-english": "https://www.polyu.edu.hk/study/pg/taught-postgraduate/admission-requirements-tpg",
    "hkust-ba-dates": "https://msba.hkust.edu.hk/admission/application-schedule-procedures",
    "hkust-ba-fees": "https://msba.hkust.edu.hk/admission/program-fee-expenses",
    "hkust-ba-req": "https://msba.hkust.edu.hk/admission/admission-requirements",
    "hku-business-admissions": "https://masters.hkubs.hku.hk/admissions/",
    "hku-business-faq": "https://masters.hkubs.hku.hk/faqs/",
}


def domain(url):
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.netloc != parts.hostname:
        return None
    return next((d for d in DOMAINS if parts.netloc == d or parts.netloc.endswith("." + d)), None)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "svg", "noscript", "template"):
            self.hidden += 1
        elif tag in (
            "p",
            "div",
            "h1",
            "h2",
            "h3",
            "h4",
            "br",
            "li",
            "td",
            "th",
            "tr",
            "section",
            "article",
        ):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "svg", "noscript", "template"):
            self.hidden = max(self.hidden - 1, 0)

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)

    def text(self):
        return "\n".join(" ".join(s.split()) for s in "".join(self.parts).splitlines() if s.strip())


class Reader:
    """One serial worker per university. Respect robots before every page, including redirects."""

    def __init__(self):
        self.rules = {}
        self.opener = build_opener(NoRedirect)
        self.next_at = 0
        self.delay = 2.0
        self.stopped = set()

    def request(self, url):
        sleep(max(0, self.next_at - monotonic()))
        self.next_at = monotonic() + self.delay
        req = Request(url, headers={"User-Agent": AGENT + "/1.0 (admissions catalog verification)"})
        try:
            with self.opener.open(req, timeout=10) as r:
                body = r.read(3_000_001)
                if len(body) > 3_000_000:
                    return 413, ""
                return r.status, body.decode(
                    r.headers.get_content_charset() or "utf-8", errors="replace"
                )
        except HTTPError as e:
            if e.code in (403, 429):
                self.stopped.add(urlsplit(url).netloc)
            return e.code, e.headers.get("Location", "")

    def allowed(self, url):
        host = urlsplit(url).netloc
        if host in self.stopped:
            return False
        if host not in self.rules:
            self.rules[host] = None
            status, content = self.request("https://" + host + "/robots.txt")
            if status in (404, 410):
                content = ""
            elif status != 200 or "<html" in content.lower() or "<!doctype html" in content.lower():
                return False
            rule = RobotFileParser()
            rule.parse(content.splitlines())
            rate = rule.request_rate(AGENT)
            self.delay = max(
                self.delay,
                rule.crawl_delay(AGENT) or 0,
                rate.seconds / rate.requests if rate and rate.requests else 0,
            )
            self.next_at = max(self.next_at, monotonic() + self.delay)
            self.rules[host] = rule
        return bool(self.rules[host] and self.rules[host].can_fetch(AGENT, url))

    def fetch(self, url):
        school = domain(url)
        for _ in range(4):
            if not school or domain(url) != school:
                return url, "off_domain", ""
            if not self.allowed(url):
                return url, "restricted_or_unknown_robots", ""
            code, html = self.request(url)
            if code in (301, 302, 303, 307, 308) and html:
                url = urljoin(url, html)
                continue
            if code != 200:
                return url, "http_" + str(code), ""
            if any(
                marker in html.lower()
                for marker in ("_incapsula_resource", "noindex,nofollow", "cf-chl-")
            ):
                self.stopped.add(urlsplit(url).netloc)
                return url, "restricted", ""
            page = Text()
            page.feed(html)
            text = page.text()
            return url, "ok" if text else "empty", text
        return url, "redirect_limit", ""


def audit(items, dest):
    reader = Reader()
    for slug, url in items:
        try:
            final, status, text = reader.fetch(url)
        except Exception as exc:
            final, status, text = url, "failed_" + type(exc).__name__, ""
        row = dict(
            slug=slug,
            url=final,
            status=status,
            checked_at=datetime.now(timezone.utc).isoformat(),
            digest=sha256(text.encode()).hexdigest() if text else None,
        )
        if dest:
            (dest / (slug + ".txt")).write_text(text, encoding="utf-8")
            (dest / (slug + ".json")).write_text(json.dumps(row), encoding="utf-8")
        print(json.dumps(row), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("slugs", nargs="*", help="Lead slugs. Default: all.")
    parser.add_argument(
        "--pages", type=Path, help="Optional local review directory. Avoid committing full page text."
    )
    args = parser.parse_args()
    if args.pages:
        args.pages.mkdir(parents=True, exist_ok=True)
    targets = {**EXTRAS, **{p["slug"]: p["url"] for p in json.loads((ROOT / "leads.json").read_text())}}
    if set(args.slugs) - targets.keys():
        parser.error("Unknown slug")
    groups = defaultdict(list)
    for slug, url in targets.items():
        if not args.slugs or slug in args.slugs:
            groups[domain(url)].append((slug, url))
    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(lambda items: audit(items, args.pages), groups.values()))


if __name__ == "__main__":
    main()
