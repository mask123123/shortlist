const { _electron } = require('playwright-core')
const path = require('node:path')
const { tmpdir } = require('node:os')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { DEFAULT_URL } = require('../src/policy.cjs')
const out = path.resolve(__dirname, '../dist/standalone')
const archive = path.join(
  out,
  'Shortlist-' + require('../package.json').version + '-darwin-' + process.arch + '.zip',
)
const supplied = process.env.SHORTLIST_TEST_BUNDLE
if (supplied !== undefined) {
  assert.ok(path.isAbsolute(supplied), 'SHORTLIST_TEST_BUNDLE must be an absolute path')
  assert.equal(path.basename(supplied), 'Shortlist.app')
  assert.ok(fs.lstatSync(supplied).isDirectory(), 'Expected a Shortlist.app directory')
}
// Own only this temp directory. A supplied bundle may be on a read-only mounted disk image.
const scratch = fs.mkdtempSync(path.join(fs.realpathSync(tmpdir()), 'sl-smoke-'))
const extraction = path.join(scratch, 'archive')
const bundle = supplied === undefined ? path.join(extraction, 'Shortlist.app') : path.normalize(supplied)
const executablePath = path.join(bundle, 'Contents/MacOS/Shortlist')
const button = (page, name) => page.getByRole('button', { name, exact: true })
const content = '姓名：Desktop Demo\n均分：85/100\n雅思总分：6.0\n雅思最低单项：5.5\n专业：商务分析'
const user = 'desktop-' + randomUUID() + '@example.com'
const pw = randomUUID()
const dir = path.join(scratch, 'profile')
const config = path.join(dir, 'Local/installation.json')
let app
let origin
let invite
let children = []

function verifySignature() {
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle])
  const plist = path.join(bundle, 'Contents/Info.plist')
  assert.equal(execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleDisplayName', 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim(), 'Shortlist')
}

async function open() {
  app = await _electron.launch({
    executablePath,
    args: [
      '--lang=zh-CN',
      '--user-data-dir=' + dir,
      '--use-mock-keychain',
      '--host-resolver-rules=MAP *.hkust.edu.hk ~NOTFOUND,MAP hkust.edu.hk ~NOTFOUND',
    ],
    cwd: scratch,
    env: { PATH: process.env.PATH, HOME: scratch, CFFIXED_USER_HOME: scratch, SHORTLIST_URL: '' },
    timeout: 25000,
  })
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  assert.equal(await app.evaluate(({ app }) => app.isPackaged), true)
  const page = await app.firstWindow({ timeout: 52000 })
  page.setDefaultTimeout(12000)
  await page.waitForURL((u) => u.protocol === 'http:' || u.pathname.endsWith('/offline.html'))
  const prefs = JSON.parse(fs.readFileSync(config, 'utf8'))
  assert.ok(prefs.port >= 20000)
  assert.equal(fs.statSync(config).mode & 0o777, 0o600)
  if (!origin) origin = 'http://127.0.0.1:' + prefs.port
  assert.ok(page.url().startsWith(origin + '/'))
  assert.notEqual(page.url(), DEFAULT_URL)
  assert.equal(await page.evaluate(() => typeof window.shortlist?.openPortal), 'function')
  assert.equal(await page.evaluate(() => typeof window.shortlist?.checkProgram), 'function')
  const code = await app.evaluate(async ({ Menu, dialog }) => {
    const item = Menu.getApplicationMenu().getMenuItemById('invite')
    let code
    const original = dialog.showMessageBox
    try {
      dialog.showMessageBox = async (_, options) => {
        code = options.detail
        return { response: 0 }
      }
      await item.click()
      return code
    } finally {
      dialog.showMessageBox = original
    }
  })
  if (!invite) invite = code
  assert.ok(code && code === invite && code === prefs.invite)
  assert.equal((await fetch(origin + '/api/v1/health')).status, 403)
  assert.equal(await page.evaluate(async () => (await fetch('/api/v1/health')).status), 200)
  const pid = app.process().pid
  const descendants = execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' })
    .trim()
    .split('\n')
  const services = execFileSync('ps', ['-p', descendants.join(','), '-o', 'ppid=,pid=,command='], {
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/))
    .filter(
      (match) =>
        match &&
        Number(match[1]) === pid &&
        /^(?:next-server )|runtime\/(?:web\/web-child.cjs|api\/shortlist-server)/.test(match[3]),
    )
  children = services.map((match) => Number(match[2]))
  assert.equal(children.length, 2)
  const api = services.find((match) => match[3].includes('runtime/api/shortlist-server'))
  const sockets = execFileSync('lsof', ['-nP', '-a', '-p', api[2], '-iTCP', '-sTCP:LISTEN', '-Fn'], {
    encoding: 'utf8',
  })
  const listener = sockets.match(/^n127\.0\.0\.1:(\d+)$/m)
  assert.ok(listener && Number(listener[1]) >= 20000)
  assert.equal((await fetch('http://127.0.0.1:' + listener[1] + '/api/v1/health')).status, 403)
  return page
}

async function close() {
  const closed = app.waitForEvent('close', { timeout: 13500 })
  await app.firstWindow().then((p) => p.close())
  await closed
  app = null
  await delay(150)
  await assert.rejects(fetch(origin + '/api/v1/health', { signal: AbortSignal.timeout(1000) }))
  for (const pid of children) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
}

async function expandTools(page) {
  const more = page.locator('nav button[data-more-tools]')
  if ((await more.getAttribute('aria-expanded')) === 'false') await more.click()
  assert.equal(await more.getAttribute('aria-expanded'), 'true')
}

// Only synthetic accounts and documents in the throwaway package test. The school
// origin is served by an in-process handler. Its DNS is explicitly disabled above.
async function checkAssisted(page) {
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  await app.evaluate(({ app, dialog }) => {
    const original = dialog.showMessageBox
    const fixture = (globalThis.admissions = { prompts: 0, posts: 0, valid: false })
    const register = (ses) => {
      ses.protocol.handle('https', async (request) => {
        if (request.url !== 'https://shortlist-fixture.hkust.edu.hk/form')
          return new Response('', { status: 403 })
        if (request.method === 'GET')
          return new Response(
            '<form action="/form" method="post"><label>Full name<input name="fullName" required></label><label>GPA<input name="gpa" required></label><button type="submit">Submit application</button></form>',
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          )
        if (request.method !== 'POST') return new Response('', { status: 403 })
        fixture.posts++
        const entries = new URLSearchParams(await request.text())
        fixture.valid = entries.get('fullName') === 'Desktop Demo' && entries.get('gpa') === '85'
        return new Response('<p>Sandbox receipt</p>', { headers: { 'content-type': 'text/html' } })
      })
    }
    app.on('session-created', register)
    dialog.showMessageBox = async (_win, opts) => {
      const valid =
        opts.defaultId === 0 &&
        opts.cancelId === 0 &&
        opts.buttons?.[1] === '确认递交' &&
        opts.detail.includes('shortlist-fixture.hkust.edu.hk/form')
      return { response: valid && ++fixture.prompts === 1 ? 1 : 0 }
    }
    fixture.restore = () => {
      app.removeListener('session-created', register)
      dialog.showMessageBox = original
      delete globalThis.admissions
    }
  })
  try {
    await expandTools(page)
    await page.locator('nav').getByRole('button', { name: '网申浏览器', exact: true }).click()
    await button(page, '辅助网申').click()
    await page
      .getByLabel('网申入口', { exact: true })
      .fill('https://shortlist-fixture.hkust.edu.hk/form')
    await button(page, '打开网申浏览器').click()
    let sidebar
    for (let n = 0; n < 100 && !sidebar; n++) {
      await delay(70)
      sidebar = app.windows().find((w) => w.url().endsWith('/portal.html'))
    }
    assert.ok(sidebar, 'no application panel')
    sidebar.setDefaultTimeout(8500)
    await sidebar.locator('#scan:enabled').click()
    await sidebar.locator('#fields input').nth(1).waitFor()
    assert.equal(await sidebar.locator('#fields input').count(), 2)
    assert.equal(await app.evaluate(() => globalThis.admissions.posts), 0)
    await sidebar.locator('#fill').click()
    await sidebar.getByText(/已填写 2 项/).waitFor()
    await sidebar.locator('#review').click()
    await sidebar.locator('#confirm').check()
    assert.equal(await app.evaluate(() => globalThis.admissions.posts), 0)
    await sidebar.locator('#commit').click()
    for (let n = 0; n < 80; n++) {
      if (await app.evaluate(() => globalThis.admissions.valid)) break
      await delay(80)
    }
    assert.deepEqual(
      await app.evaluate(() => {
        const { prompts, posts, valid } = globalThis.admissions
        return { prompts, posts, valid }
      }),
      { prompts: 1, posts: 1, valid: true },
    )
    console.log(
      'PASS isolated packaged UI: project, verified profile fields, native confirmation and single synthetic delivery',
    )
  } finally {
    await page.evaluate(() => window.shortlist.closeApplication())
    await app.evaluate(() => globalThis.admissions.restore())
  }
}

async function checkOfficialPage(page) {
  const report = path.join(dir, 'Catalog', 'report.json')
  assert.equal(fs.existsSync(report), false)
  await button(page, '官网依据').click()
  const inspect = button(page, '检查本项目官网')
  await inspect.waitFor()
  await app.evaluate(({ dialog }) => {
    const original = dialog.showMessageBox
    const fixture = (globalThis.catalogFixture = { calls: 0 })
    fixture.restore = () => {
      dialog.showMessageBox = original
      fixture.cancel?.()
      delete globalThis.catalogFixture
    }
    fixture.shown = new Promise((resolve) => {
      dialog.showMessageBox = async (_, options) => {
        if (++fixture.calls > 1 || !fixture.armed) return { response: 0 }
        resolve(options)
        return new Promise((done) => {
          fixture.cancel = () => done({ response: 0 })
        })
      }
    })
  })
  try {
    for (const invalid of [null, 4, '../hkust-msba', 'https://example.org', 'missing-program']) {
      const answer = await page.evaluate((value) => window.shortlist.checkProgram(value), invalid)
      assert.deepEqual(answer, { ok: false, reason: 'invalid' })
    }
    assert.equal(await app.evaluate(() => globalThis.catalogFixture.calls), 0)
    await app.evaluate(() => {
      globalThis.catalogFixture.armed = true
    })
    await inspect.click()
    const prompt = await app.evaluate(() =>
      Promise.race([
        globalThis.catalogFixture.shown,
        new Promise((resolve) => setTimeout(resolve, 3500)),
      ]),
    )
    assert.equal(prompt?.defaultId, 0)
    assert.equal(prompt.cancelId, 0)
    assert.equal(prompt.buttons[0], '取消')
    assert.match(prompt.detail, /hkust-msba/)
    assert.match(prompt.detail, /公开页面/)
    assert.match(prompt.detail, /IP 地址/)
    assert.match(prompt.detail, /不会发送档案/)
    assert.deepEqual(await page.evaluate(() => window.shortlist.checkProgram('hkust-msba')), {
      ok: false,
      reason: 'busy',
    })
    await app.evaluate(() => globalThis.catalogFixture.cancel())
    await page
      .getByText(/已取消检查/)
      .first()
      .waitFor()
    assert.equal(await app.evaluate(() => globalThis.catalogFixture.calls), 1)
    assert.equal(fs.existsSync(report), false)
  } finally {
    await app.evaluate(() => globalThis.catalogFixture.restore())
  }
  console.log('PASS local catalog check, invalid selectors, duplicate action and default cancellation')

  // Opt in only for the fixed public program. Never auto-accept a second or unrelated prompt.
  if (process.env.SHORTLIST_LIVE_CHECK !== '1') return
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), path.join(scratch, 'profile'))
  await app.evaluate(({ dialog }) => {
    const original = dialog.showMessageBox
    globalThis.restoreCheckPrompt = () => {
      dialog.showMessageBox = original
      delete globalThis.restoreCheckPrompt
    }
    let consumed = false
    dialog.showMessageBox = async (_, options) => {
      const confirm =
        !consumed &&
        options.message === '检查本项目官网？' &&
        options.detail.includes('（hkust-msba）') &&
        options.buttons[1] === '检查官网'
      consumed = true
      return { response: confirm ? 1 : 0 }
    }
  })
  try {
    const result = await page.evaluate(() => window.shortlist.checkProgram('hkust-msba'))
    assert.equal(result.ok, true)
    assert.equal(result.slug, 'hkust-msba')
    assert.equal(JSON.parse(fs.readFileSync(report, 'utf8')).programs[result.slug].status, result.status)
    const { status, total, failed, cached } = result
    console.log('PASS isolated public HKUST catalog check', { status, total, failed, cached })
  } finally {
    await app.evaluate(() => globalThis.restoreCheckPrompt())
  }
}

async function run() {
  fs.mkdirSync(dir, { mode: 0o700 })
  if (supplied === undefined) {
    fs.mkdirSync(extraction, { mode: 0o700 })
    execFileSync('ditto', ['-x', '-k', archive, extraction])
  }
  verifySignature()
  console.log('PASS strict macOS signature for ' + (supplied ? 'supplied app' : 'extracted archive'))
  let p = await open()
  console.log('PASS packaged app, invitation menu, private API and two local services')
  const language = p.locator('.auth .language-picker select')
  await language.selectOption('en')
  await button(p, 'New here? Create a local account').waitFor()
  const inviteLabel = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('invite').label)
  assert.equal(await inviteLabel(), 'Show Beta Invitation Code')
  await p.reload()
  await button(p, 'New here? Create a local account').waitFor()
  assert.equal(await language.inputValue(), 'en')
  await language.selectOption('auto')
  await button(p, '首次使用？创建本机账号').waitFor()
  assert.equal(await inviteLabel(), '查看内测邀请码')
  console.log('PASS bilingual sign-in, native menu, reload and system language reset')
  await button(p, '首次使用？创建本机账号').click()
  await app.evaluate(({ dialog }) => {
    const original = dialog.showMessageBox
    globalThis.inviteSeen = new Promise((resolve) => {
      dialog.showMessageBox = async (_, options) => {
        dialog.showMessageBox = original
        resolve(options.detail)
        return { response: 0 }
      }
    })
  })
  await button(p, '查看本机邀请码').click()
  assert.ok(
    await app.evaluate(
      async (_, value) =>
        (await Promise.race([
          globalThis.inviteSeen,
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ])) === value,
      invite,
    ),
  )
  assert.equal(await p.locator('[name="invite_code"]').inputValue(), '')
  assert.equal((await p.locator('body').textContent()).includes(invite), false)
  console.log('PASS registration sheet uses local invitation without exposing the code to the page')
  await p.locator('[name="name"]').fill('Desktop Demo')
  await p.locator('[name="email"]').fill(user)
  await p.locator('[name="password"]').fill(pw)
  await p.locator('[name="invite_code"]').fill(invite)
  await button(p, '创建账号').click()
  await p.locator('.ob-shell').waitFor()
  await button(p, '香港').click()
  await button(p, '新加坡').click()
  const area = p.getByLabel('意向专业', { exact: true })
  await area.fill('商业分析')
  await area.press('Enter')
  await button(p, '下一步').click()
  await p.getByLabel('选择申请材料', { exact: true }).setInputFiles({
    name: '测试简历.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(content),
  })
  await p.getByRole('button', { name: /识别 1 份文件/ }).click()
  await p.getByText('确认你的申请档案').waitFor()
  await button(p, '确认并开始选校').click()
  await p.locator('.program').nth(105).waitFor({ state: 'attached' })
  await button(p, 'QS 全球前 100').click()
  await p.locator('.world-schools button').nth(102).waitFor({ state: 'attached' })
  await p.getByLabel('搜索全球院校或项目').fill('UCL machine learning')
  await p.locator('.world-course h3').filter({ hasText: /machine learning/i }).first().waitFor()
  await button(p, '港新选校').click()
  console.log('PASS packaged worldwide directory and search')
  await p.getByLabel('搜索院校或项目').fill('商业分析理学硕士')
  await p.locator('.program-main .program-name strong').first().waitFor()
  await p.getByLabel('搜索院校或项目').fill('hkust-msba')
  assert.equal(await p.locator('.program-main .program-name strong').textContent(), '商业分析理学硕士')
  assert.equal(await p.locator('.program-main .program-original').textContent(), 'MSc in Business Analytics')
  await p.locator('.program-main').click()
  await button(p, '收藏项目').click()
  await button(p, '已收藏').waitFor()
  console.log('PASS registration, onboarding, material import, 106 programs and HKUST favorite')
  await checkOfficialPage(p)
  await close()
  console.log('PASS local ports released and both child processes terminated on window close')
  p = await open()
  await p.locator('html.native-mac nav').waitFor()
  const rail = p.locator('nav.sidebar')
  assert.equal(await rail.locator('[data-route]').count(), 8)
  const brand = await rail.locator('.brand').boundingBox()
  assert.ok(brand && brand.y >= 36, 'Leave room for macOS window controls')
  await button(p, '折叠侧栏').click()
  await button(p, '展开侧栏').click()
  await p.keyboard.press('Meta+k')
  const finder = p.getByRole('combobox', { name: '搜索功能' })
  await finder.fill('home')
  await finder.press('Enter')
  await p.locator('.dashboard').waitFor()
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('body')).backgroundColor), 'rgba(0, 0, 0, 0)')
  await p.evaluate(async () => {
    const art = new Image()
    art.src = '/art/quad.svg'
    await art.decode()
  })
  console.log('PASS Shortlist display name, macOS controls, translucent background, sidebar and keyboard navigation')
  await expandTools(p)
  await p
    .locator('nav')
    .getByRole('button', { name: /^我的收藏/ })
    .click()
  await p.locator('.program-main').waitFor()
  assert.equal(await p.locator('.program').count(), 1)
  const saved = await p.evaluate(async () => {
    const profile = await (await fetch('/api/v1/profile')).json()
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('shortlist-files')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const files = await new Promise((resolve) => {
      const request = db.transaction('files').objectStore('files').getAll()
      request.onsuccess = () => resolve(request.result)
    })
    db.close()
    return { profile, data: await files[0]?.text() }
  })
  assert.equal(saved.data, content)
  assert.equal(Number(saved.profile.ielts), 6)
  assert.ok(saved.profile.fields.includes('Business Analytics'))
  const coaching = await p.evaluate(async () => (await fetch('/api/v1/coaching')).json())
  assert.ok(coaching.skills.length > 0 && coaching.model_enabled === false)
  console.log('PASS local coaching catalog and demo state without external model credentials')
  const [schedules, community, integrations] = await p.evaluate(async () =>
    Promise.all(
      ['automations/schedules', 'community', 'integrations'].map(async (endpoint) => {
        const response = await fetch('/api/v1/' + endpoint)
        if (!response.ok) throw Error('Unavailable endpoint ' + endpoint)
        return response.json()
      }),
    ),
  )
  assert.ok(schedules.length >= 2 && schedules.every((item) => !item.enabled))
  assert.deepEqual(community.mine, [])
  assert.deepEqual(integrations.grants, [])
  const marks = require('../scripts/resources.json').public.filter((file) => file.startsWith('marks/'))
  assert.equal(marks.length, 10)
  assert.ok(
    await p.evaluate(
      async (files) =>
        (
          await Promise.all(
            files.map(async (file) => {
              const image = new Image()
              image.src = '/' + file
              await image.decode()
              return image.naturalWidth > 0
            }),
          )
        ).every(Boolean),
      marks,
    ),
  )
  assert.ok(
    await app.evaluate(
      ({ Menu }) => Menu.getApplicationMenu().getMenuItemById('switch-service')?.enabled,
    ),
  )
  console.log(
    'PASS opt-in schedules, empty community and integration records, ten school marks and service menu',
  )
  console.log(
    'PASS relaunch preserved stable origin, session, SQLite profile, favorite and exact IndexedDB file bytes',
  )
  await checkAssisted(p)
  await close()
  verifySignature()
  console.log('PASS macOS signature remains valid after both launches')
}

run()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    if (app) await app.close().catch(() => {})
    fs.rmSync(scratch, { recursive: true, force: true })
  })
