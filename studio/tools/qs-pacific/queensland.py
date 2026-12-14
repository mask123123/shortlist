"""Refresh public faculty listings. Never request the linked study portal."""

import hashlib
import json
import re
import sys
from datetime import UTC, datetime
from pathlib import Path
from time import monotonic, sleep
from urllib.parse import urljoin, urlsplit
from urllib.robotparser import RobotFileParser

import httpx
from bs4 import BeautifulSoup

DATA = Path(__file__).resolve().parents[2] / ".runtime" / "qs-pacific"
AGENT = "ShortlistCatalog/1.0"
DIRECT = [
    "https://about.uq.edu.au/faculties-institutes/bel/study",
    "https://about.uq.edu.au/faculties-institutes/hmbs/study",
    "https://hass.uq.edu.au/postgraduate-coursework-programs",
]
SCIENCE = "https://planner.science.uq.edu.au/postgraduate-programs"
ENGINEERING = "https://www.eait.uq.edu.au/study-plans/postgraduate"
ALLOWED = {urlsplit(url).hostname for url in [*DIRECT, SCIENCE, ENGINEERING]}


def text(node):
    return " ".join(node.get_text(" ", strip=True).split())


def main():
    DATA.mkdir(parents=True, exist_ok=True)
    rules, times, rows, fetched = {}, {}, {}, {}
    cached = "--offline" in sys.argv

    def add(name, source, url=None):
        target = urljoin(source, url or source)
        if urlsplit(target).scheme != "https" or not urlsplit(target).netloc.endswith(".uq.edu.au"):
            return
        if not name.startswith("Master of ") or len(name) > 140:
            return
        rows.setdefault(
            name, {"name": name, "url": target, "source": source, "fetched": fetched[source]}
        )
        (DATA / "uq.json").write_text(json.dumps(list(rows.values()), indent=2))

    with httpx.Client(headers={"User-Agent": AGENT}, timeout=16, follow_redirects=False) as client:

        def get(url):
            host = urlsplit(url).hostname
            if host not in ALLOWED or not url.startswith("https://"):
                raise ValueError("Non-faculty host")
            if host not in rules:
                rule_path = DATA / (host + ".robots")
                if cached:
                    policy = rule_path.read_text()
                else:
                    policy = client.get(f"https://{host}/robots.txt").raise_for_status().text
                    rule_path.write_text(policy)
                if "User-agent:" not in policy:
                    raise ValueError("No usable robots policy")
                rules[host] = RobotFileParser()
                rules[host].parse(policy.splitlines())
                times[host] = monotonic()
            if not rules[host].can_fetch(AGENT, url):
                raise ValueError("Check permissions")
            page_path = DATA / (hashlib.sha256(url.encode()).hexdigest() + ".html")
            if cached:
                if not page_path.exists():
                    return BeautifulSoup("", "html.parser")
                fetched[url] = datetime.fromtimestamp(page_path.stat().st_mtime, UTC).isoformat()
                return BeautifulSoup(page_path.read_text(), "html.parser")
            sleep(max(0, times[host] + 1 - monotonic()))
            response = client.get(url)
            times[host] = monotonic()
            if response.status_code in {301, 302, 404, 410}:
                print("Skip", url, response.status_code, flush=True)
                return BeautifulSoup("", "html.parser")
            page_path.write_text(response.raise_for_status().text)
            fetched[url] = datetime.now(UTC).isoformat()
            return BeautifulSoup(response.text, "html.parser")

        for page in DIRECT:
            doc = get(page)
            for a in doc.select(
                'a[href*="/programs/master-"],a[href$="/master-business-administration-mba"]'
            ):
                title = text(a)
                if "hass.uq.edu.au" in page:
                    heading = a.find_previous("h2")
                    if not heading or text(heading) != "Masters Programs":
                        continue
                    title = "Master of " + title
                add(title, page, a["href"])

        doc = get(ENGINEERING)
        for a in doc.select("a[href]"):
            if text(a).startswith("Master of "):
                title = re.sub(r" \(PDF,.*$", "", text(a)).split(" - ")[0]
                add(title, ENGINEERING)
        print("Faculty names", len(rows), flush=True)
        links = {a["href"]: text(a) for a in get(SCIENCE).select('a[href*="/postgraduate/"]')}
        for page, subject in links.items():
            if "/" in subject or not page.startswith(
                "https://planner.science.uq.edu.au/postgraduate/"
            ):
                continue
            plan = get(page)
            tabs = [
                text(tab) for tab in plan.select("a.tabs__link") if text(tab).startswith("Master")
            ]
            print("Science", subject, tabs, flush=True)
            if tabs and plan.h1 and subject.lower() in text(plan.h1).lower():
                add("Master of " + subject, page)
    print("Collected", len(rows), flush=True)


if __name__ == "__main__":
    main()
