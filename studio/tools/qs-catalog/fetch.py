"""Bounded public catalogue collection. Run from the repository root."""

import hashlib
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from urllib.robotparser import RobotFileParser

import httpx

ROOT = Path(__file__).parent
CACHE = Path(".runtime/qs-public")
SCHOOLS = {
    s["domain"]: s for s in json.loads(Path("server/catalog/qs2027.json").read_text())
}
ALTERNATES = {
    "durham.ac.uk": ["dur.ac.uk"],
    "hkust.edu.hk": ["hkust.hk"],
    "adelaide.edu.au": ["adelaideuni.edu.au"],
    "isct.ac.jp": ["titech.ac.jp"],
}
AGENT = "ShortlistCatalogue/1.0"


def allowed(url, domain):
    parts = urlsplit(url)
    h = parts.hostname or ""
    return (
        parts.scheme == "https"
        and not parts.username
        and not parts.password
        and parts.port in (None, 443)
        and any(
            h == d or h.endswith("." + d) for d in [domain, *ALTERNATES.get(domain, [])]
        )
    )


def key(url):
    return CACHE / (
        urlsplit(url).hostname + "-" + hashlib.sha256(url.encode()).hexdigest()[:12]
    )


def cached(url):
    p = key(url)
    meta = Path(str(p) + ".json")
    if meta.is_file() and p.is_file():
        return json.loads(meta.read_text()), p.read_text()
    return None, None


def run(job):
    domain, urls = job
    last = 0
    policies = {}
    with httpx.Client(headers={"User-Agent": AGENT}, timeout=12) as client:

        def download(url, robot=False):
            nonlocal last
            if (hit := cached(url))[0]:
                return hit
            target = url
            for _ in range(5):
                if not allowed(target, domain):
                    raise ValueError("external redirect")
                origin = urljoin(target, "/robots.txt")
                delay = 1
                if not robot:
                    if origin not in policies:
                        _m, rule = download(origin, True)
                        policy = RobotFileParser()
                        policy.parse(rule.splitlines())
                        policies[origin] = policy
                    policy = policies[origin]
                    if not policy.can_fetch(AGENT, target):
                        raise ValueError("robots")
                    delay = max(delay, policy.crawl_delay(AGENT) or 0)
                time.sleep(max(0, last + delay - time.monotonic()))
                last = time.monotonic()
                with client.stream("GET", target) as response:
                    if response.is_redirect:
                        target = urljoin(target, response.headers["location"])
                        continue
                    if robot and response.status_code in (404, 410):
                        data = ""
                    else:
                        response.raise_for_status()
                        raw = bytearray()
                        for part in response.iter_bytes():
                            raw.extend(part)
                            if len(raw) > 16_000_000:
                                raise ValueError("response too large")
                        data = raw.decode(response.encoding or "utf8", errors="replace")
                        if robot and "<html" in data[:1500].lower():
                            raise ValueError("invalid robots")
                    meta = {
                        "domain": domain,
                        "url": target,
                        "requested": url,
                        "fetched": datetime.now(UTC).isoformat(timespec="seconds"),
                    }
                    p = key(url)
                    p.write_text(data)
                    Path(str(p) + ".json").write_text(json.dumps(meta))
                    return meta, data
            raise ValueError("redirect limit")

        for url in urls:
            try:
                meta, data = download(url)
                print(domain, len(data), meta["url"], flush=True)
            except (httpx.HTTPError, ValueError, OSError, LookupError) as e:
                print(domain, "ERROR", url, str(e).splitlines()[0][:105], flush=True)
                if isinstance(e, httpx.HTTPStatusError) and e.response.status_code in (
                    403,
                    429,
                    503,
                ):
                    break


if __name__ == "__main__":
    CACHE.mkdir(parents=True, exist_ok=True)
    jobs = {}
    for line in (ROOT / "directories.txt").read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        url = "https://" + line
        domain = next(d for d in SCHOOLS if allowed(url, d))
        if sys.argv[1:] and domain not in sys.argv[1:]:
            continue
        job = jobs.setdefault(domain, [])
        if url not in job:
            job.append(url)
    with ThreadPoolExecutor(12) as pool:
        list(pool.map(run, jobs.items()))
