"""Read programme pages for sites where the sitemap alone does not identify a degree."""

import re
import sys
from concurrent.futures import ThreadPoolExecutor

from fetch import ROOT, SCHOOLS, allowed, cached, run

PATTERNS = {
    "tum.de": r"/studium/studienangebot/detail/[\w-]+-master-[\w-]+/?$",
    "universite-paris-saclay.fr": r"/en/education/masters-degree/[\w-]+/?$",
    "cam.ac.uk": r"/courses/directory/[a-z0-9]+/?$",
    "imperial.ac.uk": r"/study/courses/postgraduate-taught/2027/(?!pg-scholarships|fees-and-funding|how-to-apply)[a-z0-9-]+/$",
    "unsw.edu.au": r"/study/postgraduate/master-[a-z0-9-]+/?$",
    "uts.edu.au": r"/courses/master-[a-z0-9-]+/?$",
    "adelaide.edu.au": r"/study/degrees/master-[a-z0-9-]+/?$",
    "unimelb.edu.au": r"/find/courses/graduate/master-[a-z0-9-]+/?$",
    "sydney.edu.au": r"/courses/courses/pc/master-[a-z0-9-]+\.html$",
    "bristol.ac.uk": r"/study/postgraduate/taught/(?:msc|ma|meng|llm|med|mba|mres|m[a-z]{1,5})-[a-z0-9-]+/?$",
    "cuhk.edu.hk": r"/programmes/[a-z0-9-]+/m[a-z]{1,10}-[a-z0-9-]+/?$",
}


def links():
    jobs = {}
    for line in (ROOT / "directories.txt").read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        u = "https://" + line
        d = next(d for d in SCHOOLS if allowed(u, d))
        if d not in PATTERNS:
            continue
        if ".xml" not in u:
            continue
        _meta, doc = cached(u)
        if doc:
            for url in re.findall("<loc>([^<]+)</loc>", doc):
                if allowed(url, d) and re.search(PATTERNS[d], url):
                    jobs.setdefault(d, {})[url] = u
    for i in range(1, 41):
        jobs.setdefault("ed.ac.uk", {})[
            "https://study.ed.ac.uk/programmes/postgraduate-taught?page=" + str(i)
        ] = ""
    return jobs


if __name__ == "__main__":
    tasks = links()
    for d, v in tasks.items():
        print(d, len(v), flush=True)
    with ThreadPoolExecutor(10) as pool:
        list(
            pool.map(
                run,
                [
                    (d, list(v))
                    for d, v in tasks.items()
                    if not sys.argv[1:] or d in sys.argv[1:]
                ],
            )
        )
