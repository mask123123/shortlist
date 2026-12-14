# /// script
# requires-python = ">=3.10"
# dependencies = ["beautifulsoup4>=4.12,<5", "pdfplumber==0.11.11"]
# ///
"""Harvest public master's directories at Japanese and Korean institutions."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import tempfile
import time
from urllib.parse import urljoin, urlsplit, urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

from bs4 import BeautifulSoup
import pdfplumber

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCES = json.loads((HERE / 'sources.json').read_text())
ROSTER = {r['domain']: r['name'] for r in json.loads((ROOT / 'server/catalog/qs2027.json').read_text())
          if r['country'] in {'South Korea', 'Japan'}}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError('Verify changed catalogue source')


def text(node):
    return ' '.join(node.stripped_strings) if node else ''


class Catalogue:
    def __init__(self, directory):
        self.directory = directory
        self.rows = {}

    def file(self, key):
        path = self.directory / key
        if not path.exists():
            # The Korean department directory loads its public list after the page renders.
            body = None
            if key == 'korea.json':
                url = urljoin(SOURCES['koream.html'], '/main/ajax_board.html')
                body = urlencode(dict(mkind='sch_major_en', keyfield='', key='', tab='all', tbl='in_bbs_major_en')).encode()
            else:
                url = SOURCES[key]
            time.sleep(1.5)
            req = Request(url, data=body, headers={'User-Agent': 'Shortlist-Catalog/1.0 (university programme directory)'})
            with build_opener(NoRedirect()).open(req, timeout=60) as resp:
                raw = resp.read(60_000_001)
                if not raw or len(raw) > 60_000_000:
                    raise ValueError('Unexpected size for ' + key)
            path.write_bytes(raw)
        return path

    def html(self, key):
        return BeautifulSoup(self.file(key).read_text(encoding='utf-8'), 'html.parser')

    def add(self, key, title, anchor=None, page=None):
        url = source = SOURCES[key]
        host = urlsplit(source).hostname
        domain = next(d for d in ROSTER if ('.' + host).endswith('.' + d))
        if page:
            url += f'#page={page}'
        elif anchor:
            candidate = urljoin(source, anchor.get('href', ''))
            target = urlsplit(candidate)
            if target.scheme == 'https' and ('.' + (target.hostname or '')).endswith('.' + domain) and not target.username:
                url = candidate
        name = ' '.join(title.split())
        if not name or len(name) > 200 or re.search(r'http|\d{7}|@|\ufffd|Doctoral Program', name):
            raise ValueError('Invalid course name in ' + key)
        stamp = self.file('korea.json' if key == 'koream.html' else key).stat().st_mtime
        self.rows.setdefault((domain, name.casefold()), dict(
            name=name, school=ROSTER[domain], domain=domain, degree='Master', url=url,
            source=source, fetched=datetime.fromtimestamp(stamp, timezone.utc).isoformat(timespec='seconds')))

    def snu(self):
        key = 'snu.pdf'
        with pdfplumber.open(self.file(key)) as doc:
            if 'Programs Offered' not in doc.pages[54].extract_text():
                raise ValueError('SNU Spring 2027 guide changed')
            for page in doc.pages[54:63]:
                header = page.find_tables()[0]
                if header.extract()[1][3] != 'M':
                    raise ValueError('Check the SNU degree columns')
                # Body rows have only horizontal rules. Reuse the M/C/D header's column positions.
                columns = sorted({x for row in header.rows for box in row.cells if box for x in (box[0], box[2])})
                rows = page.extract_tables({'vertical_strategy': 'explicit', 'explicit_vertical_lines': columns})[0]
                for r in rows[2:]:
                    if r[3] != '◯':
                        continue
                    # A spanning department cell crosses the guide's column separator on page 57.
                    name = (r[1] + r[2]) if r[2] == 'tudies' else (r[2] or r[1])
                    self.add(key, name.strip('()').lstrip('*#').removesuffix(' Major'), page=page.page_number)

    def yonsei(self):
        key = 'yonsei.pdf'
        with pdfplumber.open(self.file(key)) as doc:
            for page in doc.pages[13:16]:
                for table in page.extract_tables():
                    if table[1][2] != 'MD':
                        raise ValueError('Check Yonsei degree columns')
                    for r in table[2:]:
                        if r[2] == '○':
                            self.add(key, r[1], page=page.page_number)

    def korea(self):
        key = 'koream.html'
        self.file(key)
        markup = json.loads(self.file('korea.json').read_text())['content']
        for box in BeautifulSoup(markup, 'html.parser').select('.major_box'):
            for heading in box.select('.major_sub_tit'):
                if text(heading) == 'Master’s Program':
                    for course in heading.parent.select('li'):
                        name = text(course).replace('，', ', ')
                        if name == 'Community Health and Social Epidemiology)':
                            name = name[:-1]
                        if name and name != '-':
                            self.add(key, name, box.select_one('a.major_btn.home'))
        key = 'kub.html'
        doc = self.html(key)
        links = {text(a): a for a in doc.select('a[href^="/eng/mba/"]')}
        for h in doc.select('th'):
            if text(h).endswith((' MBA', ' MIM')):
                self.add(key, text(h), links.get(text(h)))

    def kaist(self):
        key = 'kaist.html'
        for card in self.html(key).select('ul.ul-accordion > li'):
            # Greyed-out degrees are marked as exceptions. Integrated-only programs are excluded.
            degrees = [text(li) for li in card.select('.dv-accordion-info > div > ul > li:not(.exception)')]
            if "Master's" in degrees:
                self.add(key, text(card.select_one('h5 span')), card.select_one('h5 a[href]'))

    def japan(self):
        key = 'tokyo.html'
        for tr in self.html(key).select('table tr'):
            cells = tr.select('td')
            if len(cells) >= 3 and ('M:' in text(cells[-2]) or text(cells[-3]).startswith('Master of ')):
                self.add(key, text(cells[-3]), cells[-3].select_one('a[href]'))
        key = 'kyoto.html'
        for tab in self.html(key).select('table'):
            if any(text(cell).startswith(("Master's", "MBA")) for cell in tab.select('td,th')):
                title = tab.find_previous('h4')
                self.add(key, text(title), title.select_one('a[href]'))
        key = 'isctc.html'
        for tr in self.html(key).select('table tr'):
            cells = tr.select('td')
            if len(cells) == 4 and text(cells[1]) == 'M':
                self.add(key, text(cells[0]) + ' (IGP C)', cells[0].select_one('a[href]'))
        key = 'osaka.pdf'
        with pdfplumber.open(self.file(key)) as doc:
            table = doc.pages[5].extract_tables()[1]
            if 'Course/Program' not in table[0][3]:
                raise ValueError('Check the Osaka degree table')
            for row in table[1:]:
                if row[2] in {'M', 'M/D'}:
                    lines = [s for s in row[3].splitlines() if s.isascii()]
                    self.add(key, ' '.join(lines), page=6)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, help='Private cache directory. Omit for a fresh crawl.')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        catalogue = Catalogue(args.cache or Path(tmp))
        catalogue.snu()
        catalogue.yonsei()
        catalogue.korea()
        catalogue.kaist()
        catalogue.japan()
        rows = list(catalogue.rows.values())
        totals = Counter(r['domain'] for r in rows)
        print(totals, len(rows))
        if set(totals) != set(ROSTER) or min(totals.values()) < 8 or len(rows) < 550:
            raise ValueError('Unexpected coverage, inspect before import')
        dest = ROOT / '.runtime/qs-jk/programs.json'
        dest.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile('w', dir=dest.parent, encoding='utf-8', delete=False) as f:
            json.dump(rows, f, ensure_ascii=False, indent=2)
        Path(f.name).replace(dest)


if __name__ == '__main__':
    main()
