"""Collect explicitly identified master's degree listings from public academic catalogues."""

import argparse
import json
import re
import subprocess
import time
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup
from pypdf import PdfReader

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = ROOT / ".runtime" / "qs-na"
SOURCES = json.loads((HERE / "sources.json").read_text())
SCHOOLS = {
    u["domain"]: u["name"]
    for u in json.loads((ROOT / "server/catalog/qs2027.json").read_text())
    if u["country"] in ("United States", "Canada")
}
MASTER = r"(?:M[A-Z][a-zA-Z]*|LLM|EdM|ScM|SM|iMSA)"
PAREN = re.compile(r"^(.*?)\s+\((" + MASTER + r"(?:/" + MASTER + r")*)\)$")


def text(node):
    return " ".join(node.get_text(" ", strip=True).split()) if node else ""


def parse(key, s):
    """Return (source title, degree, anchor) only if degree is explicit in the directory."""
    if key.startswith("gsas"):
        degree = {"gsas0": "AM", "gsas1": "ME", "gsas2": "SM"}[key]
        for a in s.select('main a[href^="/program/"]'):
            title = text(a)
            if title and title != "MS/MBA":
                yield title, degree, a
    elif key in ("hgsd", "hmpp", "pdesign"):
        for a in s.select("a[href]"):
            title = text(a)
            if (
                re.match(r"^(Mid-Career )?Master (of|in) ", title)
                and " + " not in title
                and len(title) < 104
            ):
                yield title, "Master", a
    elif key == "hed":
        for a in s.select(
            'a[href="/degrees/masters/residential"], a[href="/degrees/masters/online"]'
        ):
            if text(a) in (
                "Online Master's in Education",
                "Residential Master's in Education",
            ):
                yield text(a), "Ed.M.", a
    elif key == "hsph2":
        for a in s.select('a[href*="/program/"]'):
            if text(a) == "Master in Health Care Management":
                yield text(a), "Master", a
    elif key == "pge":
        for a in s.select('main a[href*="/academics/"]'):
            m = re.match(r"^(.+), (M\.S\.Ed\.|M\.Phil\.Ed\.)$", text(a))
            if m:
                yield *m.groups(), a
    elif key == "pnurse":
        for a in s.select("a[href]"):
            if text(a) in (
                "Master of Professional Nursing (MPN)",
                "Master of Science in Nursing (MSN)",
                "Masters in Bioethics (MBE)",
                "Master in Law (ML)",
            ):
                yield text(a), "Master", a
    elif key.startswith("caltechp"):
        title = text(s.title).split(" | ")[0].split(" (")[0]
        if any(
            "Master" in text(t) for t in s.select("h2,h3")
        ) and "Master of Science" in text(s):
            yield title, "MS", None
    elif key.startswith("mitp"):
        field = text(s.title).split(" | ")[0]
        for heading in s.select("h2"):
            if "Degree" not in text(heading):
                continue
            content = heading.find_next("div")
            if not content:
                continue
            for node in content.select(".field-item"):
                title = text(node).rstrip("* ")
                if (
                    not re.match(r"^Master (of|in) ", title)
                    or len(title) > 120
                    or title.endswith("only")
                ):
                    continue
                m = re.search(r"\(([A-Za-z]+)\)$", title)
                degree = m[1] if m else "Master"
                clean = re.sub(r" \([A-Za-z]+\)$", "", title)
                name = re.sub(r"^Master of (?:Science|Engineering) in ", "", clean)
                if clean == "Master of Architecture":
                    continue
                if clean in (
                    "Master of Science",
                    "Master of Engineering",
                    "Master of Business Administration",
                ):
                    name = field
                if (
                    name
                    in (
                        "Architecture",
                        "Architecture Studies",
                        "Art, Culture and Technology",
                        "Civil and Environmental Engineering",
                        "Earth and Planetary Sciences",
                        "Linguistics",
                        "Real Estate Development",
                        "Transportation",
                        "Supply Chain Management",
                        "Science Writing",
                        "Technology and Policy",
                        "Computational Science and Engineering",
                        "Data, Economics, and Design of Policy",
                        "Mathematics of Data",
                    )
                    and name != "Earth and Planetary Sciences"
                ):
                    continue
                yield name, degree, None
    elif key == "harvard7":
        for a in s.select("main a[href]"):
            if text(a).startswith(
                (
                    "Master in Design Engineering",
                    "Master's in Data Science",
                    "Master's in Computational Science",
                )
            ):
                continue
            if re.match(r"Master(?:'s)? in (?!Design Engineering \()|MS/MBA:", text(a)):
                yield text(a), "MS/MBA" if "MS/MBA:" in text(a) else "Master", a
    elif key == "cmu4":
        for a in s.select("a[href]"):
            if re.match("Master(?: of |[’']s in )", text(a)):
                yield text(a), "Master", a
    elif key == "columbia5":
        for a in s.select(".program-card__title a"):
            yield text(a).split(" (opens")[0], "Master", a
    elif key in ("cornell", "nyu", "stanford3"):
        selectors = {
            "cornell": "li.fos-program a",
            "nyu": 'li.item a[href^="/graduate/"]',
            "stanford3": 'a[aria-label^="Program Website for "]',
        }
        for a in s.select(selectors[key]):
            title = (
                a["aria-label"].removeprefix("Program Website for ")
                if key == "stanford3"
                else text(a.select_one(".title"))
                if key == "nyu"
                else text(a)
            )
            match = PAREN.match(title)
            if match:
                yield *match.groups(), a
    elif key == "mit4":
        for a in s.select('p a[href*="/degree-charts/"]'):
            name = text(a)
            degrees = re.findall(r"\b(SM|MEng|MASc|MBA|MArch|MCP)\b", name)
            if degrees:
                yield name, " & ".join(degrees), a
    elif key == "caltech3":
        for title in ("Aeronautics", "Space Engineering"):
            if "Master’s Degree in " + title in text(s):
                yield title, "MS", None
    elif key == "penn3":
        for a in s.select('a[href*="/degree-programs/"]'):
            if re.match(
                r"(?:(?:Global|International) )?Master of ", text(a)
            ) and not re.search(r"Courses|Certificates", text(a)):
                yield text(a), "Master", a
    elif key == "yale":
        for card in s.select(".program-listing__item"):
            a = card.select_one(".program-listing__item--info a")
            for d in card.select(".program-listing__degree li"):
                if "Master of" in text(d):
                    yield text(a), text(d).split(" - ")[0], a
    elif key == "jhu":
        for a in s.select("li.item a"):
            if "Master's" in {text(t) for t in a.select(".keyword")}:
                title = text(a.select_one(".title"))
                m = re.match(
                    r"(.+?), (Master of [a-zA-Z ]+|"
                    + MASTER
                    + r"(?:/"
                    + MASTER
                    + r")*)$",
                    title,
                )
                if m:
                    yield *m.groups(), a
    elif key == "berkeley":
        for t in s.select(".flyout__header"):
            title = text(t.select_one("h2"))
            m = re.match(r"^(.+) (" + MASTER + r"(?:/" + MASTER + r")*)$", title)
            if m:
                yield *m.groups(), t.select_one(".flyout__header__text--url a")
    elif key == "chicago":
        for card in s.select("div.program[data-filter~=masters]"):
            for a in card.select(".program-detail:first-of-type a"):
                if text(a).startswith("Master"):
                    yield text(card.select_one(".program-name")), text(a), a
    elif key == "toronto":
        for row in s.select("tr[data-sgsprog-search]"):
            a = row.select_one(".sgsprog-programs__name a")
            for d in row.select(".sgsprog-degrees li"):
                if re.match(MASTER + r"\b", text(d)):
                    yield text(a), text(d), a
    elif key == "northwestern2":
        for row in s.select("tr"):
            cells = row.select("td")
            if len(cells) >= 4 and "Master" in text(cells[3]):
                for degree in text(cells[1]).split(", "):
                    if (
                        re.fullmatch(MASTER + r"(?:/" + MASTER + r")*", degree)
                        and degree != "MD"
                    ):
                        yield (
                            text(cells[0].select_one("strong")),
                            degree,
                            row.select_one("a.arrow-link"),
                        )
    elif key.startswith("ubc"):
        for a in s.select("td.views-field-title a"):
            if text(a).startswith(("Master ", "Dual Master ")):
                m = re.search(r"\(([^()]+)\)$", text(a))
                yield text(a), m[1] if m else "Master", a
    elif key == "ucla":
        for card in s.select(".major-container"):
            a = card.select_one(".title p a")
            for d in card.select('[title^="Masters offered:"]'):
                deg = d["title"].split(":")[-1].strip()
                if deg and "PhD" not in deg:
                    for degree in deg.split(" & "):
                        yield text(a), degree, a
    elif key == "brown2":
        for card in s.select(".views-row"):
            if "Master" in text(card.select_one(".term-item")):
                a = card.select_one("h2 a")
                yield (
                    text(a),
                    text(card.select_one(".views-field-field-program-degree-type"))
                    or "Master",
                    a,
                )
    elif key == "duke3":
        for a in s.select('main p a[href*="/academics/programs-degrees/"]'):
            yield text(a), "Master", a
    elif key == "utexas2":
        for row in s.select("#textcontainer table tr"):
            cells = row.select("td")
            if len(cells) == 2:
                for degree in text(cells[1]).split(", "):
                    if re.fullmatch(MASTER, degree):
                        yield text(cells[0]), degree, None
    elif key.startswith("uiuc"):
        for card in s.select("ilw-accordion-panel"):
            m = re.match(
                r"(.+?)(?: [–-])? [\(]?((?:i?" + MASTER + r"|PSM))\)?(?: \(Online\))?$",
                text(card.select_one("h2")),
            )
            if m:
                yield (
                    m[1]
                    + (
                        " (Online)" if "(Online)" in text(card.select_one("h2")) else ""
                    ),
                    m[2],
                    card.select_one(".field-department-link a"),
                )
    elif key == "ucsd2":
        for item in s.select("main .blank-slate li"):
            title = text(item)
            if "†" in title or "^" in title:
                continue
            m = re.match(r"^(.+?)\s+((?:M[A-Z][A-Za-z]*\b[, ]*)+)(?:PhD.*)?$", title)
            if m:
                for degree in re.findall(MASTER, m[2]):
                    yield m[1].rstrip(","), degree, None
    elif key == "bu":
        for li in s.select("li.ma"):
            name = text(li).split(" (", 1)[0].strip()
            for a in li.select(":scope > a[href]"):
                if re.fullmatch(MASTER, text(a)):
                    yield name, text(a), a
    elif key == "purdue2":
        for row in s.select('div.program-card[data-category~="masters"]'):
            if "west-lafayette" in row["data-category"]:
                yield text(row.select_one("h2")), "Master", row.select_one("a[href]")
    elif key.startswith("uwdegree"):
        for h in s.select("h3"):
            m = re.match(r"Program of Study: (Master .+)", text(h), re.IGNORECASE)
            if m:
                yield m[1], "Master", None


def pdf_programs(file, names=None):
    pdf = PdfReader(file)

    def walk(entries):
        for item in entries:
            if isinstance(item, list):
                yield from walk(item)
            else:
                yield item

    for bookmark in walk(pdf.outline):
        if names is not None:
            href = names.get(bookmark.title.lower())
            if href:
                page = pdf.pages[
                    pdf.get_destination_page_number(bookmark)
                ].extract_text()
                sections = re.findall(
                    r"Degrees Conferred (.*?)The Graduate Faculty", page, re.DOTALL
                )
                if sections:
                    for degree in re.findall(
                        r"Master[^()]{0,130}\((M\.[A-Za-z.]{1,12})\)", sections[-1]
                    ):
                        yield bookmark.title, degree, {"href": href}
            continue
        m = re.match(r"^(.+) \((M\.[a-zA-Z.]+|LL\.M\.)\)$", bookmark.title)
        if m:
            yield (
                *m.groups(),
                {"href": "#page=" + str(pdf.get_destination_page_number(bookmark) + 1)},
            )


def get_file(key, url, refresh):
    file = DATA / (key + ".html")
    if refresh:
        tmp = file.with_suffix(".part")
        p = subprocess.run(
            [
                "curl",
                "--compressed",
                "--proto",
                "=https",
                "--proto-redir",
                "=https",
                "--max-time",
                "55",
                "--max-filesize",
                "60000000",
                "-fsSL",
                url,
                "-o",
                str(tmp),
            ],
            check=False,
        )
        if p.returncode:
            tmp.unlink(missing_ok=True)
            return None
        tmp.replace(file)
        file.with_suffix(".url").write_text(url)
    return file if file.is_file() else None


def read_page(key, url, domain, refresh):
    file = get_file(key, url, refresh)
    if file is None:
        return
    if key == "pennstate3":
        index = DATA / "pennstate.html"
        if not index.exists():
            return
        html = BeautifulSoup(index.read_bytes(), "html.parser")
        names = {
            text(a).lower(): a["href"]
            for a in html.select('a[href*="/graduate/programs/majors/"]')
        }
        rows = pdf_programs(file, names)
    elif key == "columbia6":
        chart = PdfReader(file).pages[0].extract_text().split("Undergrad Majors")[0]
        titles = [
            "Artificial Intelligence",
            "Applied Mathematics",
            "Applied Physics",
            "Materials Science and Engineering",
            "Medical Physics",
            "Biomedical Engineering",
            "Chemical Engineering",
            "Civil Engineering",
            "Computer Engineering",
            "Computer Science",
            "Data Science",
            "Carbon Management",
            "Earth & Environmental Engineering",
            "Electrical Engineering",
            "Business Analytics",
            "Financial Engineering",
            "Industrial Engineering",
            "Management Science & Engineering",
            "Operations Research",
            "Mechanical Engineering",
            "Quantum Science & Technology",
        ]
        rows = ((n, "MS", None) for n in titles if n.upper() in " ".join(chart.split()))
    elif key == "mcgill3":
        rows = pdf_programs(file)
    else:
        soup = BeautifulSoup(file.read_bytes(), "html.parser")
        if key == "uw4":
            links = dict.fromkeys(
                a["href"].split("#")[0]
                for a in soup.select('li a[href*="/program/S/"]')
                if "#program-UG-" not in a["href"]
            )
            for i, link in enumerate(links):
                if urlsplit(link).hostname not in ("uw.edu", "www.washington.edu"):
                    continue
                if refresh:
                    time.sleep(3)
                link = link.replace("https://uw.edu/", "https://www.washington.edu/")
                entry = DATA / f"uwdegree{i}.url"
                if not refresh and (
                    not entry.is_file() or entry.read_text().strip() != link
                ):
                    continue
                yield from read_page(f"uwdegree{i}", link, domain, refresh)
            return
        rows = parse(key, soup)
    fetched = datetime.fromtimestamp(file.stat().st_mtime, UTC).date().isoformat()
    for name, degree, a in rows:
        if not name or not degree or degree in ("MD", "M.D.", "PhD", "Ph.D."):
            continue
        href = urljoin(url, a.get("href", "")) if a else url
        parts = urlsplit(href)
        if parts.scheme != "https" or not ("." + (parts.hostname or "")).endswith(
            "." + domain
        ):
            href = url
        yield {
            "school": SCHOOLS[domain],
            "name": name,
            "url": href,
            "source": url,
            "degree": degree,
            "domain": domain,
            "fetched": fetched,
        }


def main():
    p = argparse.ArgumentParser()
    p.add_argument(
        "--fetch",
        action="store_true",
        help="Refresh from public directories before extracting",
    )
    args = p.parse_args()
    DATA.mkdir(parents=True, exist_ok=True)
    programs, schools = [], []
    references = json.loads((HERE / "references.json").read_text())
    for domain, cfg in SOURCES.items():
        seen = {}
        for key, url in cfg["pages"].items():
            for row in read_page(key, url, domain, args.fetch):
                seen.setdefault((row["name"], row["degree"]), row)
            if args.fetch:
                time.sleep(1.5)
        for item in references:
            if item["domain"] == domain:
                row = dict(school=SCHOOLS[domain], **item)
                seen.setdefault((row["name"], row["degree"]), row)
        print(domain, len(seen), flush=True)
        programs.extend(seen.values())
        schools.append(
            {
                "school": SCHOOLS[domain],
                "domain": domain,
                "directory": cfg["directory"],
                "scope": cfg["scope"],
                "count": len(seen),
                "coverage": "partial" if seen else "unverified",
            }
        )
    for key, items in (("schools", schools), ("programs", programs)):
        temp = DATA / (key + ".tmp")
        temp.write_text(json.dumps(items, indent=2, ensure_ascii=False) + "\n")
        temp.replace(DATA / (key + ".json"))


if __name__ == "__main__":
    main()
