const fs = require('node:fs')
const path = require('node:path')

const catalog = path.resolve(__dirname, '../../server/catalog')
const read = (file) => JSON.parse(fs.readFileSync(path.join(catalog, file), 'utf8'))
// Only exact URLs in the shipped directory may be opened externally. These
// never expand the set of trusted origins for the embedded application portal.
const directory = new Set()
for (const row of [...read('qs2027.json'), ...read('masters.json')]) {
  for (const raw of [row.url, row.source]) {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password || url.port)
      throw Error('Invalid directory URL')
    directory.add(url.href)
  }
}
// Additional public leads may open in the system browser only, never the assisted portal.
const { DatabaseSync } = require('node:sqlite')
const db = new DatabaseSync(path.resolve(__dirname, '../../../data/programs.db'), { readOnly: true })
for (const { official_url } of db.prepare('SELECT official_url FROM programs').iterate()) {
  if (!URL.canParse(official_url)) continue
  const url = new URL(official_url)
  if (url.protocol === 'https:' && !url.username && !url.password && !url.port) directory.add(url.href)
}
db.close()
fs.writeFileSync(path.resolve(__dirname, '../src/directory-links.json'), JSON.stringify([...directory].sort()))
const leads = read('leads.json')
const reviews = read('reviewed.json')
const roots = new Set()
for (const program of leads) {
  const pages = [program.url, ...(reviews[program.slug]?.facts ?? []).map((fact) => fact.url)]
  for (const page of pages) {
    const url = new URL(page)
    const root = url.hostname.split('.').slice(-3).join('.')
    if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.(edu\.hk|edu\.sg|hku\.hk)$/.test(root)) {
      throw Error('Unexpected non-university catalog origin. Review program ' + program.slug)
    }
    roots.add(root.endsWith('.hku.hk') ? 'hku.hk' : root)
  }
}
if (roots.size === 0) throw Error('No official domains')
const output = path.resolve(__dirname, '../src/domains.json')
fs.writeFileSync(output, JSON.stringify([...roots].sort(), null, 2) + '\n')
