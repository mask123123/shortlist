# /// script
# requires-python = ">=3.10"
# dependencies = ["beautifulsoup4>=4.12,<5", "pdfplumber==0.11.11"]
# ///
"""Extract 2027 master's catalogues from public university pages and PDFs."""
from datetime import datetime, timezone
import argparse
import json
from pathlib import Path
import re
import tempfile
import time
from urllib.parse import urljoin, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from bs4 import BeautifulSoup
import pdfplumber

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCES = json.loads((HERE / 'sources.json').read_text())
SCHOOLS = {r['domain']: r['name'] for r in json.loads((ROOT / 'server/catalog/qs2027.json').read_text())}
CN = '国际生·中文授课'
EN = '国际生·英语授课'
DOMESTIC = '内地招生'
INTL = '国际生'


def compact(text):
    return re.sub(r'\s+', '', text or '')


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError('Directory moved, verify the new source first')


class Collector:
    def __init__(self, directory):
        self.directory = directory
        self.opener = build_opener(NoRedirect())
        self.rows = {}
        self.sources = dict(SOURCES)

    def resource(self, key, url=None, post=None):
        if url:
            self.sources[key] = url
        url = self.sources[key]
        if key != Path(key).name or urlsplit(url).scheme != 'https':
            raise ValueError('Invalid source')
        path = self.directory / key
        if not path.exists():
            time.sleep(1.5)
            data = urlencode(post).encode() if post else None
            req = Request(url, data=data, headers={'User-Agent': 'Shortlist-Catalog/1.0 (university programme directory)'})
            with self.opener.open(req, timeout=30) as response:
                raw = response.read(16_000_001)
                if not raw or len(raw) > 16_000_000:
                    raise ValueError('Unexpected size for ' + key)
            path.write_bytes(raw)
        return path

    def html(self, key, url=None):
        return BeautifulSoup(self.resource(key, url).read_text(encoding='utf-8'), 'html.parser')

    def table(self, key, url=None):
        with pdfplumber.open(self.resource(key, url)) as pdf:
            for i, page in enumerate(pdf.pages, 1):
                if key == 'njuc.pdf' and 'Doctoral Programs' in page.extract_text():
                    break
                for tab in page.extract_tables():
                    for r in tab:
                        yield i, r

    def add(self, key, name, scope, *, page=None, url=None, fetched_from=None):
        source = self.sources[key]
        host = urlsplit(source).hostname
        domain = next(d for d in SCHOOLS if ('.' + host).endswith('.' + d))
        link = url or (source + (f'#page={page}' if page else ''))
        dest = urlsplit(link)
        if dest.scheme != 'https' or not ('.' + dest.hostname).endswith('.' + domain):
            raise ValueError('Off-site programme URL')
        name = ' '.join(name.split()).strip()
        if not name or len(name) > 180 or re.search(r'@|https?:|\d{8}|专业名称|研究方向|招生计划|\ufffd', name):
            raise ValueError('Invalid programme title in ' + key)
        title = name + (f'（{scope}）' if scope else '')
        stamp = (self.directory / (fetched_from or key)).stat().st_mtime
        row = dict(school=SCHOOLS[domain], name=title, url=link, source=source, degree='Master',
                   domain=domain, fetched=datetime.fromtimestamp(stamp, timezone.utc).isoformat(timespec='seconds'))
        self.rows.setdefault((domain, title.casefold()), row)

    def pku(self):
        for key, scope in [('pkuc.html', CN), ('pkue.html', EN), ('pku2.html', DOMESTIC)]:
            for a in self.html(key).select('a[href$=".pdf"]'):
                href = a['href']
                if not re.fullmatch(r'\./zsml_ss_(?:lxs_cn|lxs_en|yx)_\d+\.pdf', href):
                    continue
                filename = href[2:]
                for i, r in self.table(filename, urljoin(SOURCES[key], href)):
                    if len(r) < 4 or not r[0]:
                        continue
                    if scope == DOMESTIC:
                        if re.fullmatch(r'S?[0-9A-Z]{6}', r[0]):
                            self.add(filename, compact(r[1]), scope, page=i)
                    elif re.search(r'\([0-9A-Z]{6,7}\)', r[0]):
                        self.add(filename, compact(r[0].split('(')[0]), scope, page=i)

    def tsinghua(self):
        key = 'thu2.html'
        listing = self.html(key)
        for item in listing.select('#zsyx li[data-value]'):
            code = item['data-value']
            if not re.fullmatch(r'\d{3}', code):
                continue
            # The public directory returns one department per search.
            fields = dict.fromkeys('gjz zsyx xxfs hysp yysp sfkfzs sfqywxm sflslpxm sfzsbkzb showUsage'.split(), '')
            fields.update(xxbm=SOURCES[key].split('/')[-2], zslx='1', yxsdm=code)
            query = urljoin(SOURCES[key], '/publish/s05/s0503/querydetail')
            path = self.resource(f'thu{code}.json', query, fields)
            data = json.loads(path.read_text())['datas']
            if data['zsnd'] != '2027' or data['zslx'] != '1':
                raise ValueError('Unexpected Tsinghua catalogue year or level')
            for dept in data['zsmlYxs']:
                if dept['zsyxsdm'] != code:
                    raise ValueError('Unexpected Tsinghua department')
                for course in dept['exportZsmlYxZys']:
                    self.add(key, course['zszymc'] + '（' + dept['zsyxsmc'] + '）', INTL, fetched_from=path.name)
        key = 'thud2.html'
        for node in self.html(key).select('.zsml-tree-node a[href^="?yxsdm="]'):
            m = re.fullmatch(r'\?yxsdm=(\d{3})&ksfs=', node['href'])
            if not m:
                continue
            filename = f'thud{m[1]}.html'
            dept = compact(node.get_text())[3:]
            for elem in self.html(filename, urljoin(SOURCES[key], node['href'])).select('td h6'):
                match = re.match(r'[0-9A-Z]{6}(?:（[^）]*学位）)?(.+)', compact(elem.get_text()))
                if match:
                    self.add(filename, match[1] + '（' + dept + '）', DOMESTIC)

    def fudan(self):
        self.resource('fd2.html')
        raw = self.resource('fdd.js').read_text()
        # Parse the embedded data as JSON, never execute remote JavaScript.
        payload = json.loads(re.search(r'^var mainData = (.+);', raw, re.M)[1])
        for dept in payload['mllb_12']:
            for course in dept['exportZsmlYxZys']:
                self.add('fd2.html', course['zymc'], DOMESTIC, fetched_from='fdd.js')
        # On these page breaks the PDF has a merged column header and programme.
        headers = {'教专育业学名称': '教育学', '卫专生业毒名理称学': '卫生毒理学',
                   '药专理业学名称': '药理学', '肿专瘤业学名称': '肿瘤学', '气专象业名称': '气象'}
        for i, r in self.table('fd.pdf'):
            m = re.match(r'（(?:学术|专业)学位）(.+)', compact(r[2]))
            if m:
                self.add('fd.pdf', headers.get(m[1], m[1]), CN, page=i)
        for i, r in self.table('fde.pdf'):
            if r[3] and r[3] != 'Program':
                name = ' '.join(r[3].split()).replace('CATT OLICA', 'CATTOLICA').replace('Masterof', 'Master of')
                self.add('fde.pdf', name, EN, page=i)

    def sjtu(self):
        for cell in self.html('sjtud.html').select('table td'):
            match = re.fullmatch(r'\d{4}[A-Z0-9]{2}([一-龥].+)', compact(cell.get_text()))
            if match:
                self.add('sjtud.html', match[1], DOMESTIC)
        for key, scope in [('sjtu.pdf', CN), ('sjtue.pdf', EN)]:
            for i, r in self.table(key):
                if r[3] and not r[3].startswith('专业名称'):
                    m = re.match(r'([一-龥]+(?:（[^）]+）)?)', compact(r[3]))
                    if m:
                        self.add(key, m[1], scope, page=i)

    def nju(self):
        for i, r in self.table('njuc.pdf'):
            if r[2] and re.fullmatch(r'\d{4}[A-Z0-9]{2}', r[0] or ''):
                self.add('njuc.pdf', compact(r[2]), EN if r[3] == '英语' else CN, page=i)
        for i, r in self.table('njud.pdf'):
            match = re.fullmatch(r'\d{4}[A-Z0-9]{2}([一-龥].+)', compact(r[0]).rstrip('△'))
            if match:
                self.add('njud.pdf', match[1], DOMESTIC, page=i)

    def zju(self):
        for key, scope in [('zju.pdf', CN), ('zjue.pdf', EN)]:
            for i, r in self.table(key):
                if r[1] and r[1] != '学科/专业名称':
                    name = compact(r[1]).replace('(', '（').replace(')', '）')
                    name = name.split('（含以下')[0]
                    self.add(key, name, scope, page=i)

    def ntu(self):
        for key in ['ntu2.html', 'ntuf.html']:
            for row in self.html(key).select('tr.js-showM'):
                name = row.select_one('td.js-deptName[data-degree=M]').get_text(strip=True)
                for anchor in row.select('a[href*="degree_key/M/"]'):
                    if re.search(r'/(?:sn|org_dept_id)/[1-9]\d*$', anchor['href']):
                        self.add(key, name.removesuffix(' (Click for each division)'), '', url=urljoin(SOURCES[key], anchor['href']))
                        break


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, help='Private temporary cache. Omit to refresh from source.')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        collector = Collector(args.cache or Path(tmp))
        for method in (collector.zju, collector.sjtu, collector.nju, collector.fudan,
                       collector.ntu, collector.pku, collector.tsinghua):
            before = len(collector.rows)
            method()
            count = len(collector.rows) - before
            minimum = {'zju': 230, 'sjtu': 160, 'nju': 245, 'fudan': 260, 'ntu': 110, 'pku': 210, 'tsinghua': 175}
            if count < minimum[method.__name__]:
                raise ValueError('Inspect catalogue format: ' + method.__name__)
            print(method.__name__, count, flush=True)
        result = list(collector.rows.values())
        target = ROOT / '.runtime/qs-china/programs.json'
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile('w', dir=target.parent, delete=False, encoding='utf-8') as out:
            json.dump(result, out, ensure_ascii=False, indent=2)
        Path(out.name).replace(target)
        print(len(result), 'records')


if __name__ == '__main__':
    main()
