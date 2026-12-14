# /// script
# requires-python = ">=3.10"
# dependencies = ["beautifulsoup4>=4.12,<5"]
# ///
"""Extract Warwick, Uppsala and PSL master's directories."""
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

from bs4 import BeautifulSoup

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCES = json.loads((HERE / 'sources.json').read_text())
SCHOOLS = {row['domain']: row['name'] for row in json.loads((ROOT / 'server/catalog/qs2027.json').read_text())}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError('Check redirected source before updating')


def label(node):
    return ' '.join(node.get_text(' ', strip=True).split())


class Catalogue:
    def __init__(self, cache):
        self.cache = cache
        self.rows = {}

    def read(self, key, link=None):
        path = self.cache / key
        if not path.exists():
            time.sleep(1.5)
            req = Request(link or SOURCES[key], headers={'User-Agent': 'Shortlist-Catalog/1.0 (university programme directory)'})
            with build_opener(NoRedirect()).open(req, timeout=35) as response:
                raw = response.read(8_000_001)
                if not raw or len(raw) > 8_000_000:
                    raise ValueError('Unexpected size for ' + key)
            path.write_bytes(raw)
        return path.read_text(encoding='utf-8')

    def html(self, key):
        return BeautifulSoup(self.read(key), 'html.parser')

    def add(self, key, title, url=None, *, detail=None):
        source = SOURCES[key]
        host = urlsplit(source).hostname
        domain = next(d for d in SCHOOLS if ('.' + host).endswith('.' + d))
        target = urlsplit(url or source)
        if target.scheme != 'https' or target.hostname != host or target.username:
            raise ValueError('Check external link from ' + key)
        if not title or len(title) > 190 or re.search(r'@|https?:|\ufffd|\d{7}', title):
            raise ValueError('Unexpected name in ' + key)
        timestamp = (self.cache / (detail or key)).stat().st_mtime
        self.rows.setdefault((domain, title.casefold()), dict(
            school=SCHOOLS[domain], name=title, url=url or source, domain=domain,
            source=url if detail else source, degree='Master',
            fetched=datetime.fromtimestamp(timestamp, timezone.utc).isoformat(timespec='seconds')))

    def uppsala(self):
        key = 'uu100.html'
        doc = self.html(key)
        for anchor in doc.select('a[href^="/en/study/programme/"]'):
            match = re.fullmatch(r"(.+), (60|120) credits \(\w+\)", label(anchor))
            if match and 'Master' in match[1] and 'Autumn 2027' in label(anchor.find_parent('li')):
                # Two Wind Power Project Management options differ only by credit count.
                self.add(key, f'{match[1]} ({match[2]} credits)', urljoin(SOURCES[key], anchor['href']))
        if 'Show more hits' in label(doc):
            raise ValueError('Uppsala now has further results, recheck pagination')

    def psl(self):
        key = 'psl.html'
        english = 'psle.html'
        details = {}
        for heading in self.html(english).select('h2 a[href]'):
            if '/master/' in heading['href'] or '/masters-degree/' in heading['href']:
                details[label(heading).casefold()] = urljoin(SOURCES[english], heading['href'])
        aliases = {'ai & society': 'artificial intelligence and society',
                   'fashion and materials': 'fashion & materials enamoma-psl',
                   'biomedical engineering': 'biomedical engineering (st4health)'}
        for heading in self.html(key).select('h3'):
            if 'Master’s programs on' not in label(heading):
                continue
            for item in heading.find_next('ul').select('li'):
                name = label(item)
                lookup = aliases.get(name.casefold(), name.casefold())
                self.add(key, name, details.get(lookup))
        if 'quantum engineering' in details:
            self.add(english, 'Quantum Engineering', details['quantum engineering'])

    def warwick(self):
        # Public, explicitly allowed sitemap path. Fetch each listed degree page for its actual title.
        key = 'courses.xml'
        candidates = re.findall(
            r'<loc>(https://warwick\.ac\.uk/study/postgraduate/courses/'
            r'((?:msc|ma|masc|mba|llm|mres|mph|advanced|diploma)-[a-z0-9-]+)/)</loc>', self.read(key))
        for url, slug in candidates:
            filename = slug + '.html'
            page = BeautifulSoup(self.read(filename, url), 'html.parser')
            heading = page.select_one('h1')
            if not heading:
                raise ValueError('No course heading for ' + slug)
            title = label(heading)
            if re.search(r'\b(?:MA|MSc|MRes|MASc|LLM|MBA|MPH|Master)\b', title, re.I):
                self.add(key, title, url, detail=filename)
            else:
                print('Review title before import:', slug, title)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--cache', type=Path, help='Private cache. Omit to refresh from the universities.')
    args = cli.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        c = Catalogue(args.cache or Path(tmp))
        c.uppsala()
        c.psl()
        c.warwick()
        rows = list(c.rows.values())
        counts = Counter(r['domain'] for r in rows)
        print(counts, len(rows))
        if counts['warwick.ac.uk'] < 130 or counts['uu.se'] < 105 or counts['psl.eu'] < 50:
            raise ValueError('Unexpected coverage, inspect before import')
        dest = ROOT / '.runtime/qs-add/programs.json'
        dest.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile('w', dir=dest.parent, encoding='utf-8', delete=False) as f:
            json.dump(rows, f, ensure_ascii=False, indent=2)
        Path(f.name).replace(dest)


if __name__ == '__main__':
    main()
