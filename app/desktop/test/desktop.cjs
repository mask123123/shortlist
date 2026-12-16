const { _electron } = require('playwright-core')
const { once } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const assert = require('node:assert/strict')

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

async function run() {
  const dir = fs.mkdtempSync(path.resolve(__dirname, '../.test-'))
  let status = 503,
    instance
  const server = http.createServer((_req, res) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(
      '<title>Shortlist Demo</title><h1>Shortlist</h1><button id="school">open</button><a id="out" href="https://www.hku.hk/catalog" target="_blank">outside</a><a id="unknown" href="https://other.example/">untrusted</a><script>document.getElementById("school").onclick=()=>window.shortlist.openPortal("https://www.hku.hk/start")</script>',
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    instance = await _electron.launch({
      executablePath: require('electron'),
      args: ['--lang=zh-CN', path.join(__dirname, 'fixture-main.cjs')],
      env: {
        ...process.env,
        SHORTLIST_TEST_HOME: dir,
        SHORTLIST_TEST_PORT: String(server.address().port),
      },
      timeout: 20000,
    })
    const page = await instance.firstWindow({ timeout: 10000 })
    page.setDefaultTimeout(8000)
    await page.getByRole('button', { name: '重新连接' }).waitFor()
    assert.equal(await page.title(), 'Shortlist')
    assert.equal(await page.locator('.brand').innerText(), 'Shortlist')
    const primaryMenu = () =>
      instance.evaluate(({ Menu }) => {
        const item = Menu.getApplicationMenu().items[0]
        return [item.label, item.submenu.items[0].label]
      })
    assert.deepEqual(await primaryMenu(), ['Shortlist', '关于 Shortlist'])
    assert.equal(await page.evaluate(() => typeof window.shortlist), 'undefined')
    status = 200
    await page.getByRole('button', { name: '重新连接' }).click()
    await page.locator('#school').waitFor()
    assert.equal(await page.evaluate(() => typeof require), 'undefined')
    assert.equal(await page.evaluate(() => typeof window.shortlist.openPortal), 'function')
    const supported = await page.evaluate(() => window.shortlist.supportedPrograms)
    assert.ok(supported.includes('hkust-msba'))
    assert.ok(!supported.includes('cmu-mscf'))
    assert.equal(await page.evaluate(() => typeof window.shortlist.showLocalInvite), 'undefined')
    assert.equal(await page.evaluate(() => typeof window.shortlist.checkProgram), 'undefined')
    assert.equal(
      await instance.evaluate(
        ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]
            .webContents.getLastWebPreferences()
            .additionalArguments?.includes('--shortlist-check-program') ?? false,
      ),
      false,
    )
    console.log('PASS offline screen → retry → workspace and isolated bridge')
    const title = () =>
      instance.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('reload').label)
    assert.equal(await page.evaluate(() => window.shortlist.systemLanguage), 'zh-CN')
    assert.equal(await title(), '重新加载')
    await page.evaluate(() => window.shortlist.setLanguage('en'))
    assert.equal(await title(), 'Reload')
    assert.deepEqual(await primaryMenu(), ['Shortlist', 'About Shortlist'])
    for (const invalid of [null, 'other', { language: 'zh-CN' }]) {
      await assert.rejects(
        page.evaluate((value) => window.shortlist.setLanguage(value), invalid),
        /not supported/,
      )
    }
    assert.equal(await title(), 'Reload')
    status = 503
    await instance.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.reload())
    await page.getByRole('button', { name: 'Reconnect' }).waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'), 'en')
    assert.equal(await page.evaluate(() => typeof window.shortlist), 'undefined')
    status = 200
    await page.getByRole('button', { name: 'Reconnect' }).click()
    await page.locator('#school').waitFor()
    await page.evaluate(() => window.shortlist.setLanguage('auto'))
    assert.equal(await title(), '重新加载')
    console.log(
      'PASS native menu switches, invalid languages are rejected and offline recovery uses the chosen locale',
    )
    const prefs = await instance.evaluate(({ BrowserWindow, Menu }) => {
      const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
      return [
        p.sandbox,
        p.contextIsolation,
        p.nodeIntegration,
        !!Menu.getApplicationMenu().getMenuItemById('reload'),
      ]
    })
    assert.deepEqual(prefs, [true, true, false, true])
    await page.locator('#out').click()
    await sleep(120)
    const state = () => instance.evaluate(() => globalThis.fixture)
    assert.deepEqual((await state()).opened, [])
    assert.deepEqual((await state()).prompts, ['https://www.hku.hk/catalog'])
    await instance.evaluate(() => {
      globalThis.fixture.accept = true
    })
    await page.locator('#out').click()
    await sleep(120)
    assert.deepEqual((await state()).opened, ['https://www.hku.hk/catalog'])
    console.log('PASS application menu, foreign navigation denied and explicit external confirmation')
    const pairing = 'sms:+12025550123?&body=LINK'
    const clickPair = async (url) => {
      await page.evaluate((href) => {
        const link = document.createElement('a')
        link.href = href
        link.target = '_blank'
        link.click()
      }, url)
      await sleep(120)
    }
    await instance.evaluate(() => {
      globalThis.fixture.accept = false
    })
    await clickPair(pairing)
    assert.equal((await state()).prompts.at(-1), pairing)
    assert.deepEqual((await state()).opened, ['https://www.hku.hk/catalog'])
    await instance.evaluate(() => {
      globalThis.fixture.accept = true
    })
    const count = (await state()).prompts.length
    await clickPair(pairing + '&other=1')
    await clickPair(pairing.replace('LINK', 'START'))
    await clickPair('https://advisor.example.invalid/')
    assert.equal((await state()).prompts.length, count)
    await clickPair(pairing)
    await clickPair('https://advisor.example/')
    assert.deepEqual((await state()).opened.slice(1), [pairing, 'https://advisor.example/'])
    console.log('PASS hosted advisor and LINK require confirmation and reject unrelated links')
    for (const url of ['https://fakehku.hk', 'https://www.hku.hk/payment', 'http://www.hku.hk/']) {
      assert.ok(
        await page.evaluate(async (url) => {
          try {
            await window.shortlist.openPortal(url)
            return false
          } catch {
            return true
          }
        }, url),
      )
    }
    const schoolReady = instance.waitForEvent('window', { timeout: 8000 })
    await page.locator('#school').click()
    const school = await schoolReady
    school.setDefaultTimeout(8000)
    await school.locator('h1').waitFor()
    const schoolTitle = await instance.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().startsWith('https://www.hku.hk/'))
        .getTitle(),
    )
    assert.match(schoolTitle, /^Shortlist · www\.hku\.hk/)
    assert.equal(await school.evaluate(() => typeof window.shortlist), 'undefined')
    assert.equal(await school.evaluate(() => typeof process), 'undefined')
    assert.equal(
      await instance.evaluate(({ BrowserWindow }) => {
        const sessions = BrowserWindow.getAllWindows().map((w) => w.webContents.session)
        return (
          sessions.length === 2 &&
          sessions[0] !== sessions[1] &&
          sessions.filter((s) => s.isPersistent()).length === 1
        )
      }),
      true,
    )
    assert.equal(
      await school.evaluate(() =>
        fetch('/apply', { method: 'POST' }).then(
          () => true,
          () => false,
        ),
      ),
      false,
    )
    await school.locator('#next').click()
    await school.waitForURL('https://www.hku.hk/course')
    assert.equal(await school.evaluate(() => typeof window.shortlist), 'undefined')
    console.log(
      'PASS offline, external workspace and simulated school pages have no catalog-check bridge',
    )
    assert.ok(
      (await state()).schoolRequests.every(
        ([url, method]) => url.startsWith('https://www.hku.hk/') && method === 'GET',
      ),
    )
    const oldUrl = page.url()
    await instance.evaluate(async ({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) {
        const ids = win.webContents.getURL().startsWith('https://') ? ['blocked', 'pay'] : ['unknown']
        for (const id of ids) {
          await win.webContents.executeJavaScript(`document.getElementById('${id}').click()`)
        }
      }
    })
    await sleep(250)
    const urls = await instance.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()),
    )
    assert.deepEqual(urls.sort(), [oldUrl, 'https://www.hku.hk/course'].sort())
    console.log(
      'PASS simulated school page, isolated temporary session, same-school navigation; payment, unknown origins and POST blocked',
    )
  } finally {
    if (instance) await instance.close()
    server.closeAllConnections()
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
