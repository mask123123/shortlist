"""Extract only named degrees from public programme lists or a programme page title."""

import json
import re
from collections import Counter
from urllib.parse import parse_qs, urljoin, urlsplit

from bs4 import BeautifulSoup
from detail import links
from fetch import CACHE, ROOT, SCHOOLS, allowed, cached
from related import related

DEGREE = re.compile(
    r"\b(Master(?:[’']s|s)?|Maestría|LLM|MSc|MA|MArch|MPhil|MBA|MRes|MDes|MMus|MLitt|MFA|MPA|MPP|MPH|MEd|MEng|MSW|MFin|MComp|MAcc|MClinDent|MScDent|MAM|MDS|MSt|MScR|MScEng|MScEcon|MPlan|MFM|MIM|MMedSci|MClinRes|MCh|MChir|MPerf|MDiv|MPhilStud|MCompSc|MASt|MCL|MMan|MActSc|MPharm|MRC|MAppSc|MCoun|MBus|MSSc|MSS|MJ|MStat|MEcon|MCS|MTech|MUP|MTESOL|MPT|MHA|MHS|MFinTech|MIR|MCR|MTP|MHRM|MCI|MAccFin|MPS|MML|MLIS|MSE)\b",
    re.IGNORECASE,
)


def clean(t):
    return " ".join(t.replace("\u200b", "").split()).strip(" >")


def degree(name):
    m = DEGREE.search(name.replace(".", ""))
    return m.group(0) if m else ""


def emit(m, url, title, deg=None, source=None):
    d = m["domain"]
    if (
        not title
        or not url
        or title
        in {
            "Find your programme",
            "school_for_transdisciplinary_studies",
            "Masters by Coursework",
            "Masters by Research",
        }
    ):
        return
    title = clean(title)
    if not 4 <= len(title) <= 245 or re.search(
        r"\b(PhD|DPhil|doctorate|bachelor|undergraduate|scholarships?|bursaries|read more|graduate diploma only)\b",
        title,
        re.IGNORECASE,
    ):
        return
    url = urljoin(m["url"], url)
    if d == "ntu.edu.sg" and "?https:" in url:
        url = url.split("?")[0]
    if not allowed(url, d):
        return
    deg = deg or degree(title)
    if not deg:
        return
    yield {
        "school": SCHOOLS[d]["name"],
        "domain": d,
        "name": title,
        "degree": deg,
        "url": url,
        "source": source or m["url"],
        "fetched": m["fetched"][:10],
    }


def directory(m, doc):
    d = m["domain"]
    soup = BeautifulSoup(doc, "html.parser")
    for a in soup.select("a[href]"):
        url = a["href"]
        path = urlsplit(urljoin(m["url"], url)).path
        name = clean(" ".join(a.stripped_strings))
        deg = None
        if (
            (
                d == "ucl.ac.uk"
                and "/taught-degrees/" in path
                and a.find_parent(class_="result-item")
            )
            or d == "manchester.ac.uk"
            and re.search("/masters/courses/list/[0-9]+/", path)
            or d == "gla.ac.uk"
            and "/postgraduate/taught/" in path
            and "[" in name
            or d == "ed.ac.uk"
            and re.search("/postgraduate-taught/[0-9]+-", path)
        ):
            pass
        elif (
            d == "lse.ac.uk"
            and "/study-at-lse/graduate/" in path
            and re.match("^[A-Z0-9]{4} ", name)
        ):
            name = re.sub(r"^and [A-Z0-9]{4} ", "", name[5:])
        elif d == "birmingham.ac.uk" and "/subjects/" in path and path.count("/") >= 5:
            pass
        elif d == "sheffield.ac.uk" and "/taught/courses/2027/" in path:
            codes = re.findall(r"-(m[a-z]{1,7}|llm)(?=-|$)", path.split("/")[-1])
            if not codes or not degree(codes[-1]):
                continue
            deg = {
                "msc": "MSc",
                "ma": "MA",
                "mph": "MPH",
                "mmedsci": "MMedSci",
                "mres": "MRes",
                "llm": "LLM",
                "march": "MArch",
            }.get(codes[-1], codes[-1].upper())
            name += " " + deg
        elif d == "nottingham.ac.uk" and "/postgraduate-taught/courses/2027/" in path:
            name = a.get("title", "")
        elif d == "leeds.ac.uk" and "courses.leeds.ac.uk" in url and "M" in name:
            url = parse_qs(urlsplit(url).query).get("url", [url])[0]
            if urlsplit(url).hostname != "courses.leeds.ac.uk" or not re.match(
                "/[a-zA-Z0-9]+/", urlsplit(url).path
            ):
                continue
        elif d == "tcd.ie" and "/courses/postgraduate/courses/" in path:
            pass
        elif (
            d == "uzh.ch"
            and "/studies/programs/master/" in path
            and path.endswith(".html")
        ):
            deg = "Master"
        elif (
            d == "ethz.ch"
            and "/degree-programmes/" in path
            and a.find_parent(class_="text-image")
        ):
            h = a.find_parent(class_="text-image")
            if not h.h3:
                continue
            name = h.h3.get_text(strip=True)
            deg = degree(h.p.get_text(strip=True)) or "Master"
        elif d == "epfl.ch" and re.fullmatch(
            "/education/master/programs/[^/]+/?", path
        ):
            deg = "Master"
        elif (
            d == "polimi.it"
            and "/laurea-magistrale-programmes/programme-detail/" in path
            and a.select_one(".localised-title-title")
        ):
            name = a.select_one(".localised-title-title").get_text(strip=True)
            deg = "MSc"
        elif d == "uva.nl" and "/en/masters/masters-programmes/" in path:
            name = a.get("aria-label", "")
            deg = "Master"
        elif (
            d == "ip-paris.fr"
            and "/masters-science/" in path
            and name.endswith("Program")
        ):
            deg = "Master"
        elif d == "tudelft.nl" and "/programmes/masters/" in path and "MSc " in name:
            name = "MSc " + name.split("MSc ", 1)[1]
        elif (
            (
                d == "kth.se"
                and re.fullmatch("/en/studies/master/[^/]+", path)
                and a.parent.name == "li"
            )
            or (
                d == "ku.dk"
                and "/studies/masters/" in path
                and "card-link" in a.get("class", [])
            )
            or (
                d == "fu-berlin.de"
                and re.fullmatch(
                    "/en/studium/studienangebot/master/[^/]+/index.html", path
                )
                and "gemeinsame/" not in path
            )
        ):
            deg = "Master"
        elif (
            d == "uni-heidelberg.de"
            and "/all-subjects/" in path
            and name.startswith("Master")
            and a.find_parent("section")
        ):
            name = a.find_parent("section").h4.get_text(strip=True)
            deg = "Master"
        elif (
            d == "lmu.de"
            and a.find_parent(class_="c-link-list--default")
            and "master"
            in a.find_parent(class_="c-link-list--default")
            .get_text(strip=True)[:70]
            .lower()
        ):
            deg = "Master"
            if not allowed(url, d):
                url = m["url"]
        elif (
            d == "lu.se"
            and "/study/" in path
            and "masters-prog" in path
            or d == "kuleuven.be"
            and "/programmes/master-" in path
            or (
                d == "ntu.edu.sg"
                and ("/graduate-programme/" in path or "/admissions/graduate-" in path)
                and name.startswith(("MSc", "Master", "MASTER", "MA ", "MBA", "M.A."))
            )
        ):
            pass
        elif d == "polyu.edu.hk" and "/tpg/2027/" in path and a.select_one(".title"):
            name = a.select_one(".title").get_text(strip=True)
            if "Master" not in name:
                continue
            name = name.split(" - Master")[0]
            deg = degree(name) or "Master"
        elif d == "cityu.edu.hk" and "/programme/program-list/2027/" in path:
            name = re.sub(r"^[Pp][0-9A-Z]+ ", "", name)
            name = re.split(r"[\u3400-\u9fff]", name)[0].strip()
        elif d == "hku.hk" and name.startswith(
            ("MA in ", "Master of ", "MSc in ", "Master in ")
        ):
            name = name.removesuffix(" More").removesuffix(" Learn").split(" | ")[0]
            if not allowed(urljoin(m["url"], url), d):
                url = m["url"]
        elif d == "hkust.edu.hk" and "/academics/taught-postgraduate/msc-" in path:
            name = name.removeprefix("Image Title ")
            deg = "MSc"
        elif (
            d == "uwa.edu.au" and "coursedetails" in path and name.startswith("Master ")
        ):
            pass
        elif d == "auckland.ac.nz" and a.select_one("[data-programme-name]"):
            name = a.select_one("[data-programme-name]")["data-programme-name"]
            if not name.startswith("Master "):
                continue
        elif (
            d == "kfupm.edu.sa"
            and "/program" in path
            and "program_id=" in url
            or d == "uba.ar"
            and name.startswith("Maestría en ")
        ):
            pass
        else:
            continue
        yield from emit(m, url, name, deg)


def collect():
    seen = set()
    urls = [
        "https://" + x
        for x in (ROOT / "directories.txt").read_text().splitlines()
        if x and not x.startswith("#")
    ]
    for more in related().values():
        urls.extend(more)
    sources = links()
    urls += list(sources.pop("ed.ac.uk"))
    for u in urls:
        if ".xml" in u or ".js" in u:
            continue
        m, doc = cached(u)
        if m and m["url"] not in seen:
            seen.add(m["url"])
            yield from directory(m, doc)
    for d, items in sources.items():
        for url, source in items.items():
            m, doc = cached(url)
            if not m:
                continue
            soup = BeautifulSoup(doc, "html.parser")
            if not soup.title:
                continue
            title = clean(soup.title.get_text())
            name = clean(soup.h1.get_text(" ")) if soup.h1 else ""
            deg = None
            if d == "imperial.ac.uk":
                name = title.split("|")[0]
            if d == "sydney.edu.au":
                name = title.split(" - The University of Sydney")[0]
            if d == "tum.de":
                if "Master" not in title:
                    continue
                deg = degree(title) or "Master"
            if d == "universite-paris-saclay.fr":
                if name not in title or "Paris-Saclay" not in title:
                    continue
                deg = "Master"
            yield from emit(m, m["url"], name, deg, source)


if __name__ == "__main__":
    rows = list(
        {
            (r["domain"], r["name"].casefold(), r["url"].lower()): r for r in collect()
        }.values()
    )
    print(Counter(r["domain"] for r in rows))
    (CACHE / "programs.json").write_text(
        json.dumps(rows, ensure_ascii=False, indent=2) + "\n"
    )
