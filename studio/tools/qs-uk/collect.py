"""Supplement the QS list with publicly linked British and Irish university catalogues."""

import argparse
import json
import re
import subprocess
import time
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = ROOT / ".runtime/qs-uk"
SCH = {
    i["domain"]: i["name"]
    for i in json.loads((ROOT / "server/catalog/qs2027.json").read_text())
}
UCD = "https://hub.ucd.ie/usis/%21W_HU_MENU.P_PUBLISH?p_tag=COURSES"
DURHAM = "https://apps.dur.ac.uk/faculty.handbook/2026/PG/"
OXFORD = json.loads((HERE / "oxford.json").read_text())
DEGREE = r"(?:MSc|MSt|MPhil|MFA|MJur|MBA|MRes|MLitt)"


def clean(t):
    return " ".join(t.get_text(" ", strip=True).split())


def get_document(key, url, live):
    path = DATA / (key + ".html")
    if live:
        time.sleep(2)
        temp = path.with_suffix(".part")
        rc = subprocess.run(
            [
                "curl",
                "--compressed",
                "--max-time",
                "35",
                "--max-filesize",
                "12000000",
                "--proto",
                "=https",
                "--proto-redir",
                "=https",
                "-fsSL",
                url,
                "-o",
                str(temp),
            ],
            check=False,
        )
        if rc.returncode:
            temp.unlink(missing_ok=True)
            return None
        temp.replace(path)
        if key != "ucddata":
            path.with_suffix(".url").write_text(url)
    if not path.is_file():
        return None
    if key.startswith("dur") and path.with_suffix(".url").read_text().strip().rstrip(
        "/"
    ) != url.rstrip("/"):
        return None
    return path


def program(domain, name, degree, url, source, file):
    if not url or not name:
        raise ValueError("Missing program metadata")
    for endpoint in (url, source):
        parsed = urlsplit(endpoint)
        roots = (domain, "dur.ac.uk") if domain == "durham.ac.uk" else (domain,)
        if parsed.scheme != "https" or not any(
            ("." + (parsed.hostname or "")).endswith("." + d) for d in roots
        ):
            raise ValueError(f"Unexpected domain in {endpoint}")
    return {
        "school": SCH[domain],
        "domain": domain,
        "name": name,
        "degree": degree,
        "url": url,
        "source": source,
        "fetched": datetime.fromtimestamp(file.stat().st_mtime, UTC).date().isoformat(),
    }


def dublin(live):
    listing = get_document("ucdprograms", UCD, live)
    if not listing:
        return
    # Use the public course table's own data link exactly as published. Never reuse form data.
    m = re.search(
        r'"url"\s*:\s*"(W_HU_REPORTING.P_JSON_QUERY\?[^"]+)"', listing.read_text()
    )
    if not m:
        raise ValueError("The UCD course finder changed its public table feed")
    file = get_document("ucddata", urljoin(UCD, m[1]), live)
    if not file:
        return
    records = json.loads(file.read_text())
    if list(records["column_titles"])[:4] != [
        "COURSE_TITLE",
        "MAJR",
        "LEVL_DESC",
        "AWARD",
    ]:
        raise ValueError("UCD course table columns changed")
    for cells in records["data"]:
        degree = cells[3]
        if cells[2] not in ("Graduate Research", "Graduate Taught") or degree in (
            "MD",
            "MAO",
            "MCh",
        ):
            continue
        if not degree.startswith(("M", "LLM", "ProfMasters")):
            continue
        a = BeautifulSoup(cells[0], "html.parser").select_one("a.crslink[href]")
        if a:
            yield program(
                "ucd.ie", clean(a), degree, urljoin(UCD, a["href"]), UCD, file
            )


def durham(live):
    index = get_document("durpg", DURHAM, live)
    if not index:
        return
    directory = BeautifulSoup(index.read_bytes(), "html.parser")
    for number, a in enumerate(directory.select('a[href*="/PG/department/"]')):
        source = urljoin(DURHAM, a["href"])
        if not source.startswith(DURHAM + "department/"):
            continue
        file = get_document(f"dur{number}", source, live)
        if not file:
            continue
        for item in BeautifulSoup(file.read_bytes(), "html.parser").select(
            'a[href*="/PG/programme/"]'
        ):
            title = clean(item).partition(": ")[2]
            match = re.match(
                r"(?:(?:The Durham EBS )?Executive )?(MA|MSc|LLM|MBA|MRes|MPhil|Master)\b",
                title,
            )
            if match:
                yield program(
                    "durham.ac.uk",
                    title,
                    match[1],
                    urljoin(source, item["href"]),
                    source,
                    file,
                )


def oxford(live):
    seen = set()
    targets = set()
    for key, source in OXFORD.items():
        file = get_document(key, source, live)
        if not file:
            continue
        soup = BeautifulSoup(file.read_bytes(), "html.parser")
        for a in soup.select("a[href]"):
            if key == "oxedu2":
                title = a.parent.select_one(".featured-title")
                if not title:
                    continue
            else:
                title = a.select_one("h5") or a
            name = clean(title)
            if name.startswith("Magister Juris (MJur)"):
                degree = "MJur"
            else:
                m = re.match(
                    r"^("
                    + DEGREE
                    + r")(?:(?:\s*/\s*| and )("
                    + DEGREE
                    + r"))?\s+(?:in )?(.+)",
                    name,
                )
                if not m or "DPhil" in name:
                    continue
                degree = "/".join(v for v in m.groups()[:2] if v)
            if len(name) > 106 or name.endswith(("Courses", "Programmes")):
                continue
            dest = urljoin(source, a["href"]).replace("http://", "https://", 1)
            if not (urlsplit(dest).hostname or "").endswith(".ox.ac.uk"):
                continue
            normalized = re.sub(
                r"\b(in|the)\b|[^\w]",
                "",
                re.sub(r"\s*\(\d years?\)$", "", name).lower(),
            )
            # Omit abbreviated repeats and named pathways pointing to the same parent degree.
            if "EBSIPE" in name or name.startswith("MSc Advanced Computer Science ("):
                continue
            if normalized in seen or dest in targets:
                continue
            targets.add(dest)
            seen.add(normalized)
            yield program("ox.ac.uk", name, degree, dest, source, file)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--fetch", action="store_true", help="Refresh public catalogues before parsing"
    )
    args = parser.parse_args()
    DATA.mkdir(exist_ok=True, parents=True)
    rows = {}
    summaries = []
    for domain, method, index in [
        ("ucd.ie", dublin, UCD),
        ("durham.ac.uk", durham, DURHAM),
        (
            "ox.ac.uk",
            oxford,
            "https://www.ox.ac.uk/admissions/graduate/courses/courses-a-z-listing",
        ),
    ]:
        n = len(rows)
        for row in method(args.fetch):
            rows.setdefault((domain, row["name"], row["degree"]), row)
        count = len(rows) - n
        print(domain, count)
        summaries.append(
            {
                "school": SCH[domain],
                "domain": domain,
                "directory": index,
                "count": count,
                "coverage": "partial" if count else "unverified",
            }
        )
    for key, data in (("programs", list(rows.values())), ("schools", summaries)):
        temp = DATA / (key + ".tmp")
        temp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
        temp.replace(DATA / (key + ".json"))


if __name__ == "__main__":
    main()
