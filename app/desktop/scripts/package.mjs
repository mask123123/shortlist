import verify from './verify.cjs'
import { serviceUrl } from '../src/policy.cjs'
import { packager } from '@electron/packager'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') throw Error('Build the macOS client on a Mac.')
const root = fileURLToPath(new URL('..', import.meta.url))
const connected = process.argv.includes('--connected')
const out = path.join(root, 'dist', connected ? 'connected' : 'standalone')
const stage = path.join(out, 'bundle')
const assets = path.join(out, 'Shortlist.iconset')
const icon = path.join(out, 'Shortlist.icns')
const source = path.join(out, 'mark.svg')
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
const { name, productName, version, description, author, main } = read('package.json')
fs.mkdirSync(out, { recursive: true })
fs.rmSync(stage, { recursive: true, force: true })
fs.mkdirSync(assets, { recursive: true })
fs.mkdirSync(path.join(stage, 'src'), { recursive: true })
for (const file of read('scripts/resources.json').shell) {
  const source = path.join(root, 'src', file)
  if (!fs.lstatSync(source).isFile() || !/^[a-z-]+\.(?:js|cjs|css|html|json|svg)$/.test(file))
    throw Error('Unexpected file ' + file)
  fs.copyFileSync(source, path.join(stage, 'src', file))
}
// A hosted build contains public origins only. The local build can launch its own checkout.
function publicOrigin(raw) {
  const url = new URL(serviceUrl(raw))
  if (url.protocol !== 'https:' || url.pathname !== '/') throw Error('Expected an HTTPS origin')
  return url.origin
}
const launcher = !connected
  ? undefined
  : process.env.SHORTLIST_WEB_ORIGIN
    ? {
        origin: publicOrigin(process.env.SHORTLIST_WEB_ORIGIN),
        advisor: publicOrigin(process.env.SHORTLIST_ADVISOR_ORIGIN),
      }
    : { root: path.resolve(root, '../..'), node: process.execPath }
if (connected)
  fs.copyFileSync(path.resolve(root, '../server/catalog/leads.json'), path.join(stage, 'src/leads.json'))
fs.writeFileSync(
  path.join(stage, 'package.json'),
  JSON.stringify({ name, productName, version, author, description, main, launcher }),
)
const logo = fs.readFileSync(path.join(stage, 'src/logo.svg'), 'utf8')
fs.writeFileSync(
  source,
  logo.replace(
    'width="72" height="72" viewBox="0 0 72 72"',
    'width="1024" height="1024" viewBox="-8 -8 88 88"',
  ),
)
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const output = path.join(assets, 'icon_' + size + 'x' + size + (scale === 1 ? '' : '@2x') + '.png')
    execFileSync('sips', [
      '-s',
      'format',
      'png',
      '-z',
      String(size * scale),
      String(size * scale),
      source,
      '--out',
      output,
    ])
  }
}
execFileSync('iconutil', ['-c', 'icns', assets, '-o', icon])

const apps = await packager({
  name: 'Shortlist',
  appBundleId: 'app.shortlist.desktop',
  appCategoryType: 'public.app-category.productivity',
  dir: stage,
  out,
  icon,
  overwrite: true,
  prune: false,
  platform: 'darwin',
  arch: process.arch,
  asar: true,
  extraResource: connected ? [] : [path.join(root, 'dist/runtime')],
  // Use the integrity list supplied by the lockfile-pinned Electron npm package.
  // This also validates a cached archive when GitHub's checksum endpoint is unavailable.
  download: { checksums: read('node_modules/electron/checksums.json') },
  electronVersion: read('node_modules/electron/package.json').version,
  osxSign: {
    identity: '-',
    identityValidation: false,
    continueOnError: false,
    optionsForFile: () => ({ hardenedRuntime: false }),
  },
})
for (const dir of apps) {
  const bundle = path.join(dir, 'Shortlist.app')
  verify(bundle)
  if (connected) {
    console.log(bundle)
    continue
  }
  const archive = path.join(out, 'Shortlist-' + version + '-darwin-' + process.arch + '.zip')
  execFileSync('ditto', ['-c', '-k', '--keepParent', '--norsrc', bundle, archive])
  console.log(archive)
  console.log(bundle)
}
