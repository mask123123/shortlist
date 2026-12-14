const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { preferences } = require('../src/local.cjs')
const { dockerHelp } = require('../src/services.cjs')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shortlist-isolated-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  return root
}

test('first launch creates a stable origin and subsequent reads preserve the original config', async (t) => {
  const home = fixture(t)
  const config = path.join(home, 'installation.json')
  const result = await preferences(home)
  assert.match(result.invite, /^[A-Za-z0-9_-]{24}$/)
  assert.ok(result.port >= 20000 && result.port <= 65535)
  const before = fs.readFileSync(config)
  fs.writeFileSync(path.join(home, 'workspace.sqlite3'), 'synthetic')
  assert.deepEqual(await preferences(home), result)
  assert.deepEqual(fs.readFileSync(config), before)
})

test('missing config with prior work or a SQLite sidecar stops before selecting a new origin', async (t) => {
  const home = fixture(t)
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const name = 'workspace.sqlite3' + suffix
    const file = path.join(home, name)
    fs.writeFileSync(file, 'unchanged')
    await assert.rejects(preferences(home), /恢复 Local\/installation.json/)
    assert.deepEqual(fs.readdirSync(home), [name])
    assert.equal(fs.readFileSync(file, 'utf8'), 'unchanged')
    fs.unlinkSync(file)
  }
})

test('invalid installation files stay untouched and prompt for recovery', async (t) => {
  const home = fixture(t)
  const file = path.join(home, 'installation.json')
  for (const raw of ['{', 'null', 'false', '{}', '{"port":33222,"invite":"invalid"}', '{"port":80}']) {
    fs.writeFileSync(file, raw)
    await assert.rejects(preferences(home), /恢复 Local\/installation.json/)
    assert.equal(fs.readFileSync(file, 'utf8'), raw)
  }
})

function temporaryBeta(t, setting) {
  const root = fixture(t)
  const script = path.join(root, 'scripts', 'beta.sh')
  const envFile = path.join(root, '.runtime', 'env')
  fs.mkdirSync(path.dirname(script))
  fs.copyFileSync(path.join(__dirname, '../../scripts/beta.sh'), script)
  // The shell only sees this stub, never the Docker daemon.
  fs.writeFileSync(path.join(root, 'docker'), '#!/bin/sh\nexit 0\n', { mode: 0o700 })
  const text = 'INVITE_CODE=fixture-only\nINVITE_SIGNING_KEY=dummy\n' + setting + '\n'
  if (setting !== undefined) {
    fs.mkdirSync(path.dirname(envFile))
    fs.writeFileSync(envFile, text)
  }
  return (command, extra = {}) => {
    const result = spawnSync('/bin/sh', [script, command], {
      cwd: root,
      encoding: 'utf8',
      timeout: 3000,
      env: { PATH: root + ':/usr/bin:/bin', HOME: root, ...extra },
    })
    if (setting === undefined) assert.equal(fs.existsSync(envFile), false)
    else assert.equal(fs.readFileSync(envFile, 'utf8'), text)
    return result
  }
}

test('invite display leaves existing settings unchanged and never initializes a missing deployment', (t) => {
  assert.equal(temporaryBeta(t)('invite').status, 1)
  for (const mode of ['', 'ALLOW_SHARED_INVITE=1', 'ALLOW_SHARED_INVITE="True"']) {
    const result = temporaryBeta(t, mode)('invite')
    assert.equal(result.status, 0)
    assert.equal(result.stdout.trim(), 'fixture-only')
  }
})

test('private-only deployments direct users to personal invitations without printing a shared code', (t) => {
  assert.match(dockerHelp, /scripts\/beta.sh issue 24/)
  for (const mode of [
    'ALLOW_SHARED_INVITE=false',
    "ALLOW_SHARED_INVITE='0'  # private",
    'export ALLOW_SHARED_INVITE = "False"',
  ]) {
    const run = temporaryBeta(t, mode)
    for (const command of ['invite', 'up']) {
      const result = run(command)
      assert.equal(result.status, command === 'invite' ? 1 : 0)
      assert.match(result.stdout + result.stderr, /scripts\/beta.sh issue 24/)
      assert.doesNotMatch(result.stdout + result.stderr, /fixture-only|beta.sh invite/)
    }
  }
  const override = temporaryBeta(t, 'ALLOW_SHARED_INVITE=true')('invite', { ALLOW_SHARED_INVITE: 'false' })
  assert.equal(override.status, 1)
  assert.equal(override.stdout, '')
})
