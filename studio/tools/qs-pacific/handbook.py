"""Read the independent, public Monash Handbook's annual course listings.

This uses the public sitemap published by handbook.monash.edu in robots.txt.
Do not request the protected www.monash.edu website or any internal API.
"""

import html
import json
import re
import sys
import xml.etree.ElementTree as ET
from datetime import UTC, datetime
from pathlib import Path
from time import sleep
from urllib.robotparser import RobotFileParser

import httpx

DATA = Path(__file__).resolve().parents[2] / ".runtime" / "qs-pacific"
HOST = "https://handbook.monash.edu"
AGENT = "ShortlistCatalog/1.0"


def main():
    DATA.mkdir(parents=True, exist_ok=True)
    result = DATA / "handbook.json"
    titles = json.loads(result.read_text()) if "--resume" in sys.argv and result.exists() else {}
    robots = RobotFileParser()
    with httpx.Client(headers={"User-Agent": AGENT}, timeout=18, follow_redirects=False) as client:
        rules = client.get(HOST + "/robots.txt").raise_for_status().text
        robots.parse(rules.splitlines())
        if HOST + "/sitemap.xml" not in (robots.site_maps() or []):
            raise ValueError("Expected the published handbook sitemap")

        def read(url):
            if not url.startswith(HOST + "/") or not robots.can_fetch(AGENT, url):
                raise ValueError("Non-public or external URL")
            sleep(1)
            return client.get(url).raise_for_status().content

        def sitemap(url):
            return [n.text for n in ET.fromstring(read(url)).findall(".//{*}loc")]

        # Monash's annual courses index precedes unit and specialisation maps.
        # Screen coursework, research training and legacy award codes.
        # Course codes are candidates only. Export explicitly named masters.
        links = []
        for index in sitemap(HOST + "/sitemap.xml"):
            links = [
                u
                for u in sitemap(index)
                if re.search(r"/2027/courses/(?:[A-Z][67]\d{3,4}|3379|0498)$", u)
            ]
            if links:
                break
        if not links:
            raise ValueError("Check handbook year and course sitemap")
        print("Handbook candidates:", len(links), flush=True)
        for i, url in enumerate(links):
            if url in titles:
                continue
            try:
                markup = read(url).decode()
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code in {404, 410}:
                    continue
                raise
            match = re.search(r"<title[^>]*>([^<]+)</title>", markup, re.IGNORECASE)
            if not match or "Monash University" not in match[1]:
                raise ValueError("Missing university course title")
            titles[url] = {
                "title": html.unescape(match[1]),
                "fetched": datetime.now(UTC).isoformat(),
            }
            tmp = result.with_suffix(".new")
            tmp.write_text(json.dumps(titles, ensure_ascii=False, indent=2))
            tmp.replace(result)
            if i % 20 == 0:
                print(i + 1, titles[url]["title"], flush=True)


if __name__ == "__main__":
    main()
