import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const root = fileURLToPath(new URL('..', import.meta.url))
const web = path.resolve(root, '../web')
const built = path.join(web, '.next/standalone')
const out = path.join(root, 'dist/runtime')
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const manifest = read(path.join(root, 'scripts/resources.json'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const audit = {}
const reserved =
  /(^|\/)(?:\.env(?:\.|$)|\.runtime|\.local|\.review|\.cache|\.git|__pycache__|(?:secret|invite|local|credentials?)[.])|\.(db|db-wal|db-shm|sqlite\d*|key|pem|log|pyc|pfx|p12|local)$/i

function copy(source, relative, map) {
  const file = path.join(source, relative)
  const trustedCa = map.to === 'api/_internal/certifi/cacert.pem'
  if (
    (!trustedCa && reserved.test(relative)) ||
    !fs.lstatSync(file).isFile() ||
    fs.realpathSync(file) !== file
  )
    throw Error('Unsafe source ' + relative)
  const target = path.join(out, map.to)
  if (!target.startsWith(out + '/') || (!trustedCa && reserved.test(map.to)))
    throw Error('Unsafe destination ' + map.to)
  let data = fs.readFileSync(file)
  if (map.compiled) {
    let code = data.toString('utf8').replaceAll(web, '.')
    // Next normally fills its route cache next to the build. A signed app is immutable.
    if (relative === 'server.js' || relative === '.next/required-server-files.json') {
      code = code.replace(/"isrFlushToDisk":\s*(?:true|false)/g, '"isrFlushToDisk":false')
      if (!code.includes('"isrFlushToDisk":false'))
        throw Error('Review Next disk cache settings before packaging')
    }
    if (code.includes('/Users/')) throw Error('Found build-machine path in ' + relative)
    data = Buffer.from(code)
  }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, data, { mode: fs.statSync(file).mode & 0o755 })
  audit[map.to] = sha(data)
}

function walk(dir, fn, prefix = '') {
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const name = path.join(prefix, entry.name)
    if (entry.isSymbolicLink() || (name !== '_internal/certifi/cacert.pem' && reserved.test(name)))
      throw Error('Unsafe build file ' + name)
    if (entry.isDirectory()) walk(dir, fn, name)
    else fn(name)
  }
}

const config = read(path.join(built, '.next/required-server-files.json'))
if (Object.keys(config.config.env).length || config.appDir !== web)
  throw Error('Build using a clean local Next standalone configuration')
if (
  !fs
    .readFileSync(path.join(built, '.next/server/app/api/v1/[...path]/route.js'), 'utf8')
    .includes('SHORTLIST_DESKTOP_TOKEN')
)
  throw Error('Rebuild web with the desktop-only API guard')
fs.rmSync(out, { recursive: true, force: true })
for (const file of manifest.web) copy(built, file, { to: 'web/' + file, compiled: true })
for (const file of manifest.public) copy(path.join(web, 'public'), file, { to: 'web/public/' + file })
copy(path.join(root, 'scripts'), 'web-child.cjs', { to: 'web/web-child.cjs' })
for (const [source, dir, allowed] of [
  [built, '.next/server', /\.(?:js|json|html|meta|rsc)$/],
  [web, '.next/static', /\.(?:css|js|woff2?)$/],
]) {
  walk(path.join(source, dir), (name) => {
    if (!allowed.test(name)) throw Error('Unexpected Next file ' + name)
    const file = path.join(dir, name)
    copy(source, file, { to: 'web/' + file, compiled: !name.endsWith('woff2') })
  })
}
walk(path.join(built, 'node_modules'), (file) => {
  if (
    !manifest.webModules.some((pkg) => file.startsWith(pkg + '/')) ||
    !/(\.(?:js|cjs|node|json|css|dylib)|\/LICENSE)$/.test(file)
  )
    throw Error('Review standalone module ' + file)
  copy(built, 'node_modules/' + file, { to: 'web/node_modules/' + file })
})
const server = path.join(root, 'dist/build-api/dist/shortlist-server')
walk(server, (name) => {
  if (
    name !== 'shortlist-server' &&
    !manifest.serverData.includes(name.replace(/^_internal\//, '')) &&
    !/^_internal\/.+\.(?:so|dylib)$/.test(name) &&
    name !== '_internal/base_library.zip' &&
    name !== '_internal/certifi/cacert.pem' &&
    name !== '_internal/certifi/py.typed' &&
    !/^_internal\/[^/]+\.dist-info\/(?:RECORD|INSTALLER|REQUESTED|METADATA|WHEEL|LICENSE(?:\.txt)?|(?:top_level|entry_points)\.txt|licenses\/[^/]+)$/.test(
      name,
    )
  ) {
    if (name.endsWith('/Lorem ipsum.txt')) return
    throw Error('Review Python runtime file ' + name)
  }
  copy(server, name, { to: 'api/' + name })
})
fs.writeFileSync(path.join(root, 'dist/input-sha256.json'), JSON.stringify(audit, null, 2) + '\n')
console.log('Staged ' + Object.keys(audit).length + ' reviewed runtime files in dist/runtime')
