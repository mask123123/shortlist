# /// script
# requires-python = ">=3.10"
# dependencies = ["pdfplumber==0.11.11", "beautifulsoup4>=4.12,<5", "playwright>=1.50,<2"]
# ///
"""King's public course pagination, Sorbonne faculties and Malaya programme pages."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import tempfile
import time
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

import pdfplumber
from bs4 import BeautifulSoup
from kcl import fetch_kcl

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCES = json.loads((HERE / 'sources.json').read_text())
SCHOOLS = {r['domain']: r['name'] for r in json.loads((ROOT / 'server/catalog/qs2027.json').read_text())}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError('Check redirected source before updating')


def text(node):
    return ' '.join(node.get_text(' ', strip=True).split())


class Catalogue:
    def __init__(self, cache):
        self.cache = cache
        self.rows = {}
        self.sources = dict(SOURCES)

    def html(self, key, link=None):
        path = self.cache / key
        if link:
            self.sources[key] = link
        if not path.exists():
            time.sleep(1.5)
            req = Request(self.sources[key], headers={'User-Agent': 'Shortlist-Catalog/1.0 (university programme directory)'})
            with build_opener(NoRedirect()).open(req, timeout=45) as response:
                raw = response.read(5_000_001)
                if not raw or len(raw) > 5_000_000:
                    raise ValueError('Unexpected size for ' + key)
            path.write_bytes(raw)
        return BeautifulSoup(path.read_text(encoding='utf-8'), 'html.parser')

    def add(self, key, title, href, degree='Master'):
        source = self.sources[key]
        url = urljoin(source, href)
        domain = next(d for d in SCHOOLS if ('.' + urlsplit(source).hostname).endswith('.' + d))
        target = urlsplit(url)
        if target.scheme != 'https' or target.username or not ('.' + target.hostname).endswith('.' + domain):
            raise ValueError('Inspect programme URL: ' + url)
        if not title or len(title) > 250 or re.search(r'@|https?:|\ufffd|\d{7}', title):
            raise ValueError('Unexpected title in ' + key)
        stamp = (self.cache / ('kcl.json' if key == 'kcl.html' else key)).stat().st_mtime
        self.rows.setdefault((domain, title.casefold()), dict(
            school=SCHOOLS[domain], name=title, url=url, domain=domain,
            source=source, degree=degree, fetched=datetime.fromtimestamp(stamp, timezone.utc).isoformat(timespec='seconds')))

    def kings(self):
        key = 'kcl.html'
        path = self.cache / 'kcl.json'
        if not path.exists():
            fetch_kcl(SOURCES[key], path)
        for url, name in json.loads(path.read_text()).items():
            match = re.search(r'\b(MA|MSc|LLM|MRes|MClinDent|MPH|MBA|MDH|MMus)\b', name)
            if match:
                self.add(key, name, url, match[1])
            elif url == SOURCES['digit.html'] and 'Digital Futures MA' in text(self.html('digit.html')):
                self.add(key, name, url, 'MA')

    def sorbonne(self):
        for key, path in [('sorlet.html', '/fr/index/master-XB/'), ('sorsci.html', '/formation-sciences/offre-de-formation/masters/')]:
            for link in self.html(key).select('a[href]'):
                name = text(link)
                if link['href'].startswith(path) and re.match(r'^(DOUBLE )?MASTER\b', name, re.I):
                    self.add(key, name, link['href'])

    def science_brochure(self):
        # UM's Faculty of Science uses a separate dynamic directory. The bilingual
        # brochure gives programme names in the top half of page 2, right column.
        key = 'um.pdf'
        path = self.cache / key
        if not path.exists():
            with build_opener(NoRedirect()).open(SOURCES[key], timeout=50) as response:
                content = response.read(25_000_001)
                if len(content) > 25_000_000 or not content.startswith(b'%PDF'):
                    raise ValueError('Inspect UM brochure')
                path.write_bytes(content)
        with pdfplumber.open(path) as doc:
            column = doc.pages[1].crop((316, 0, 506, 700)).extract_text()
            if not column.startswith('FACULTY OF SCIENCE') or 'Doctor of Philosophy' not in column:
                raise ValueError('UM brochure layout changed')
            courses = column.split('Doctor of Philosophy')[0].split('\nMaster ')[1:]
            if len(courses) != 11:
                raise ValueError('UM science brochure count changed')
            for course in courses:
                name = 'Master ' + ' '.join(course.split())
                if name == 'Master of Science':
                    name += ' (Faculty of Science)'
                self.add(key, name, '#page=2')

    def malaya(self):
        key = 'umfac.html'
        for faculty in self.html(key).select('a[href^="pg-"]'):
            slug = faculty['href']
            if not re.fullmatch('pg-[a-z0-9-]+', slug) or slug == 'pg-faculties':
                continue
            filename = slug + '.html'
            for link in self.html(filename, urljoin(SOURCES[key], slug)).select('a[href]'):
                name = text(link)
                if not re.match(r'^Master(?:s)?\b', name, re.I):
                    continue
                if name in {'Master of Arts', 'Master of Science', 'Master of Philosophy'}:
                    name += ' (' + text(faculty).title() + ')'
                self.add(filename, name, link['href'])


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--cache', type=Path, help='Private cache. Omit to refresh from the universities.')
    args = cli.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        c = Catalogue(args.cache or Path(tmp))
        c.kings()
        c.sorbonne()
        c.malaya()
        c.science_brochure()
        rows = list(c.rows.values())
        counts = Counter(r['domain'] for r in rows)
        print(counts, len(rows))
        if counts['kcl.ac.uk'] < 190 or counts['um.edu.my'] < 100 or counts['sorbonne-universite.fr'] < 120:
            raise ValueError('Unexpected coverage, inspect before import')
        dest = ROOT / '.runtime/qs-more/programs.json'
        dest.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile('w', dir=dest.parent, encoding='utf-8', delete=False) as f:
            json.dump(rows, f, ensure_ascii=False, indent=2)
        Path(f.name).replace(dest)


if __name__ == '__main__':
    main()
