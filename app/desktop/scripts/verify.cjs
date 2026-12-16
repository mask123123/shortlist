const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

// macOS File Provider can add FinderInfo to app directories on a synced Desktop.
function verify(bundle) {
  const out = path.resolve(__dirname, '../dist')
  const real = fs.realpathSync(bundle)
  if (!['standalone', 'connected'].some((kind) => real.startsWith(path.join(out, kind) + '/')))
    throw Error('Unexpected bundle path')
  execFileSync('codesign', ['--verify', '--deep', bundle])
  const frameworks = path.join(bundle, 'Contents/Frameworks')
  const helpers = fs
    .readdirSync(frameworks)
    .filter((name) => name.endsWith('.app'))
    .map((name) => path.join(frameworks, name))
  for (const target of [bundle, ...helpers])
    if (fs.lstatSync(target).isSymbolicLink()) throw Error('Unexpected bundle link')
  for (let i = 0; i < 3; i++) {
    try {
      execFileSync('codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'pipe' })
      return
    } catch (err) {
      if (!String(err.stderr).includes('Finder information')) throw err
      const decorated = [bundle, ...helpers].filter((file) =>
        execFileSync('xattr', [file], { encoding: 'utf8' }).split('\n').includes('com.apple.FinderInfo'),
      )
      if (!decorated.length) throw err
      execFileSync('xattr', ['-d', 'com.apple.FinderInfo', ...decorated])
    }
  }
  execFileSync('codesign', ['--verify', '--deep', '--strict', bundle])
}
module.exports = verify
