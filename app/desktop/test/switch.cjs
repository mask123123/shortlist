const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { DOCKER_URL } = require('../src/services.cjs')
const dir = fs.mkdtempSync(path.resolve(__dirname, '../.test-'))
const preference = path.join(dir, 'service.json')
let instance

const click = (id) =>
  instance.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).click(), id)
const state = () => instance.evaluate(() => globalThis.status)
async function open(mode) {
  instance = await _electron.launch({
    executablePath: require('electron'),
    args: ['--lang=zh-CN', path.join(__dirname, 'fixture-switch.cjs')],
    env: { ...process.env, SHORTLIST_URL: '', SHORTLIST_TEST_HOME: dir },
  })
  const page = await instance.firstWindow()
  await page.getByRole('heading', { name: mode }).waitFor({ timeout: 6500 })
  assert.equal((await state()).started, mode === 'local')
  assert.equal(
    await instance.evaluate(({ Menu }) => !!Menu.getApplicationMenu().getMenuItemById('invite')),
    mode === 'local',
  )
  if (mode === 'docker') assert.equal(page.url(), DOCKER_URL)
  return page
}
async function switchAndClose(next) {
  const closed = instance.waitForEvent('close', { timeout: 9000 })
  await instance.evaluate(({ Menu }) => {
    globalThis.status.confirm = true
    setImmediate(() => Menu.getApplicationMenu().getMenuItemById('switch-service').click())
  })
  await closed
  instance = null
  assert.deepEqual(JSON.parse(fs.readFileSync(preference, 'utf8')), { mode: next })
  assert.equal(fs.statSync(preference).mode & 0o777, 0o600)
}

async function run() {
  let page = await open('local')
  await page.evaluate(() => {
    localStorage.setItem('mode', 'local')
    document.cookie = 'fixture=local; Max-Age=3600; Path=/; SameSite=Strict'
  })
  await click('switch-service')
  const warning = (await state()).prompts[0]
  assert.equal(warning.defaultId, 0)
  assert.match(warning.detail, /未保存/)
  assert.match(warning.detail, /不会自动迁移/)
  assert.equal(fs.existsSync(preference), false)
  console.log('PASS service warning, default cancel leaves the active service unchanged')
  await page.evaluate(() => window.shortlist.setLanguage('en'))
  await click('switch-service')
  assert.match((await state()).prompts.at(-1).detail, /unsaved changes/)
  await switchAndClose('docker')
  page = await open('docker')
  await click('docker-invite')
  assert.equal((await state()).prompts[0].message, 'Docker invitation code')
  await page.evaluate(() => window.shortlist.setLanguage('auto'))
  assert.match((await state()).prompts[0].detail, /scripts\/beta.sh invite/)
  assert.match((await state()).prompts[0].detail, /scripts\/beta.sh issue 24/)
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem('mode'), document.cookie]), [
    null,
    '',
  ])
  await page.evaluate(async () => {
    localStorage.setItem('mode', 'docker')
    document.cookie = 'fixture=docker; Max-Age=3600; Path=/; SameSite=Strict'
    await fetch('/api/v1/health')
  })
  assert.ok((await state()).requests.every((req) => req.url.startsWith(DOCKER_URL) && !req.token))
  console.log(
    'PASS Docker session isolated from local storage, cookies, invitation and internal authentication',
  )
  await switchAndClose('local')
  page = await open('local')
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem('mode'), document.cookie]), [
    'local',
    'fixture=local',
  ])
  console.log('PASS switch back after restart preserves the original independent workspace')
}
run()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    if (instance) await instance.close()
    fs.rmSync(dir, { force: true, recursive: true })
  })
