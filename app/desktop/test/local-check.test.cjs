const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const { execFileSync, spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { catalogChecks } = require('../src/local.cjs')

// Run the actual check entry point against a test-only catalog module. No HTTP or app imports.
const mock = `
import json, os, signal, sys, time
from pathlib import Path

def main():
    assert sys.argv[1] == '--catalog-check' and len(sys.argv) == 3
    slug = sys.argv[-1]
    assert Path.cwd().name == 'Catalog'
    assert Path(os.environ['HOME']).resolve() == Path.cwd()
    assert not any(k in os.environ for k in (
        'DATABASE_URL','INVITE_CODE','INVITE_SIGNING_KEY','SHORTLIST_DESKTOP_TOKEN','USER','SHELL',
    ))
    assert 'uvicorn' not in sys.modules
    path = Path(os.environ['CATALOG_REPORT'])
    assert path.resolve() == Path.cwd() / 'report.json'
    if slug == 'wait':
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        Path('started').write_text(str(os.getpid()))
        time.sleep(8)
    if slug == 'excess':
        print('x' * 8200, flush=True)
        time.sleep(8)
    if slug == 'malformed':
        print('not a report')
        return
    if slug == 'busy':
        print(json.dumps(dict(ok=False,reason='busy')))
        return
    result = dict(ok=True,slug=slug,status='changed',checked_at='2026-12-14T02:03:04.123456+00:00',
                  changed=['ielts'],total=2,failed=1,cached=path.exists(),extra='unwanted')
    if slug == 'wrong':
        result['slug'] = 'some-other-program'
    if slug == 'double':
        print(json.dumps(result))
    if slug == 'program':
        path.write_text('report')
    print(json.dumps(result))
`

function fixture(t, timeoutMs) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'sl-check-'))
  const home = path.join(root, 'Catalog')
  const api = path.join(root, 'api')
  const exe = path.join(api, 'shortlist-server')
  const catalog = path.join(api, '_internal/catalog')
  fs.mkdirSync(catalog, { recursive: true })
  fs.mkdirSync(path.join(api, 'catalog'))
  fs.writeFileSync(path.join(api, 'catalog', '__init__.py'), '')
  fs.writeFileSync(path.join(api, 'catalog', 'local_check.py'), mock)
  const keys = ['program', 'busy', 'wrong', 'wait', 'malformed', 'double', 'excess']
  fs.writeFileSync(path.join(catalog, 'leads.json'), JSON.stringify(keys.map((slug) => ({ slug }))))
  const python = execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], {
    encoding: 'utf8',
  }).trim()
  const runner = fs.readFileSync(path.join(__dirname, '../python/runner.py'), 'utf8')
  fs.writeFileSync(exe, '#!' + python + '\n' + runner, { mode: 0o700 })
  const checks = catalogChecks(exe, home, timeoutMs)
  t.after(async () => {
    await checks.stop()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { root, home, exe, ...checks }
}

async function started(home) {
  const marker = path.join(home, 'started')
  for (let i = 0; i < 120; i++) {
    if (fs.existsSync(marker)) {
      const value = Number(fs.readFileSync(marker, 'utf8'))
      if (value > 0) return value
    }
    await delay(25)
  }
  throw Error('test process did not start')
}

const failed = (reason) => ({ ok: false, reason })

test('reject unlisted ids and URLs without starting a worker or creating any workspace', async (t) => {
  const job = fixture(t)
  for (const input of [
    null,
    {},
    9,
    '',
    'https://example.org',
    '../program',
    'not-listed',
    'program\n',
    '--help',
  ]) {
    assert.deepEqual(await job.checkProgram(input), failed('invalid'))
  }
  assert.deepEqual(fs.readdirSync(job.root), ['api'])
})

test('only the whitelisted result crosses the boundary and reports persist between runs', async (t) => {
  const job = fixture(t)
  const expected = {
    ok: true,
    slug: 'program',
    status: 'changed',
    checked_at: '2026-12-14T02:03:04.123456+00:00',
    changed: ['ielts'],
    total: 2,
    failed: 1,
    cached: false,
  }
  assert.deepEqual(await job.checkProgram('program'), expected)
  assert.deepEqual(await job.checkProgram('program'), { ...expected, cached: true })
  assert.deepEqual(await job.checkProgram('busy'), failed('busy'))
  await job.stop()
  assert.deepEqual(fs.readdirSync(job.home), ['report.json'])
  assert.equal(fs.existsSync(path.join(job.root, 'Local')), false)
  assert.deepEqual(await job.checkProgram('program'), failed('unavailable'))
})

test('untrusted output, excess bytes and spawn failure are contained', async (t) => {
  const job = fixture(t, 2500)
  for (const key of ['wrong', 'double', 'malformed', 'excess']) {
    assert.deepEqual(await job.checkProgram(key), failed('unavailable'))
  }
  assert.equal((await job.checkProgram('program')).ok, true)
  fs.unlinkSync(job.exe)
  assert.deepEqual(await job.checkProgram('program'), failed('unavailable'))
})

test('only one inspection runs; stopping closes even a worker ignoring SIGTERM', async (t) => {
  const job = fixture(t)
  const first = job.checkProgram('wait')
  assert.deepEqual(await job.checkProgram('program'), failed('busy'))
  const pid = await started(job.home)
  await job.stop()
  assert.deepEqual(await first, failed('unavailable'))
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
})

test('timeout frees the slot and no worker keeps the catalog open', async (t) => {
  const job = fixture(t, 1200)
  const first = job.checkProgram('wait')
  const pid = await started(job.home)
  assert.deepEqual(await first, failed('timeout'))
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  assert.equal((await job.checkProgram('program')).ok, true)
})

test('loss of the parent pipe exits the Python worker independently of the JS stop routine', async (t) => {
  const job = fixture(t)
  fs.mkdirSync(job.home)
  const child = spawn(job.exe, ['--catalog-check', 'wait'], {
    cwd: job.home,
    env: { HOME: job.home, PATH: '/usr/bin:/bin', CATALOG_REPORT: path.join(job.home, 'report.json') },
    stdio: ['pipe', 'ignore', 'ignore'],
  })
  const exited = once(child, 'close')
  try {
    assert.equal(await started(job.home), child.pid)
    child.stdin.end()
    assert.deepEqual(await exited, [1, null])
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
})

test('packaged catalog modules can read a fresh cached check without loading student services', async (t) => {
  const job = fixture(t)
  const api = path.dirname(job.exe)
  const manifest = require('../scripts/resources.json')
  for (const name of [...manifest.server, ...manifest.serverData]) {
    if (!name.startsWith('catalog/')) continue
    fs.copyFileSync(path.resolve(__dirname, '../../server', name), path.join(api, name))
  }
  fs.copyFileSync(path.join(api, 'catalog/leads.json'), path.join(api, '_internal/catalog/leads.json'))

  // Even if a future cache regression attempts to fetch, the test stays offline.
  const launcher = fs.readFileSync(job.exe, 'utf8')
  const guard = `
import sys
def offline(event, args):
    if event.startswith('socket.'):
        raise RuntimeError('offline test')
sys.addaudithook(offline)
`
  fs.writeFileSync(job.exe, launcher.replace('\n', '\n' + guard + '\n'))
  const slug = 'hkust-msba'
  const snapshot = JSON.parse(fs.readFileSync(path.join(api, 'catalog/baseline.json'), 'utf8'))
  snapshot.local = { checked: { [slug]: new Date().toISOString() } }
  fs.mkdirSync(job.home)
  fs.writeFileSync(path.join(job.home, 'report.json'), JSON.stringify(snapshot))
  const result = await job.checkProgram(slug)
  assert.deepEqual(result, { ok: true, slug, ...snapshot.programs[slug], cached: true })
  assert.equal(fs.existsSync(path.join(job.root, 'Local')), false)
  assert.deepEqual(fs.readdirSync(job.home).sort(), ['report.json', 'report.lock'])
})
