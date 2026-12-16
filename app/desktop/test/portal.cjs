const { _electron } = require('playwright-core')
const { once } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const [program] = require('../../server/catalog/leads.json')
const base = 'https://www.cityu.edu.hk'
const email = 'demo@example.invalid'
const request = {
  url: base + '/fixture',
  slug: program.slug,
  officialUrl: program.url,
  title: program.name,
  userId: 1,
  profile: {
    name: 'Demo Student',
    email,
    gpa: 3.85,
    major: 'History',
    university: 'Other',
    notes: 'Private test note',
  },
}
async function waitFor(predicate, label) {
  const end = Date.now() + 7000
  do {
    const result = await predicate()
    if (result) return result
    await delay(50)
  } while (Date.now() < end)
  throw Error('Timed out: ' + label)
}

async function run() {
  const home = fs.mkdtempSync(path.resolve(__dirname, '../.test-'))
  let app
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ id: 1, email, name: 'Demo Student' }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(
      '<button id="open">Apply</button><button id="end">Log out</button><script>document.querySelector("#open").onclick=()=>window.shortlist.startApplication(window.config);document.querySelector("#end").onclick=()=>window.shortlist.closeApplication()</script>',
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    app = await _electron.launch({
      executablePath: require('electron'),
      args: ['--lang=zh-CN', path.join(__dirname, 'fixture-portal.cjs'), '--use-mock-keychain'],
      env: {
        ...process.env,
        SHORTLIST_TEST_HOME: home,
        SHORTLIST_TEST_PORT: String(server.address().port),
      },
      timeout: 20000,
    })
    const homePage = await app.firstWindow({ timeout: 9000 })
    homePage.setDefaultTimeout(7000)
    await homePage.locator('#open').waitFor()
    assert.equal(await homePage.evaluate(() => typeof window.shortlist.startApplication), 'function')
    await homePage.evaluate((r) => {
      window.config = r
    }, request)
    const state = () => app.evaluate(() => globalThis.fixture)
    const posts = async () => (await state()).requests.filter((r) => r.method === 'POST')
    const site = (code) =>
      app.evaluate(({ BrowserWindow }, js) => {
        const panel = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().endsWith('/portal.html'),
        )
        return panel.contentView.children[0].webContents.executeJavaScript(js)
      }, code)
    const open = async () => {
      await homePage.locator('#open').click()
      const page = await waitFor(
        () => app.windows().find((w) => !w.isClosed() && w.url().endsWith('/portal.html')),
        'trusted sidebar',
      )
      page.setDefaultTimeout(6000)
      await page.locator('#scan:enabled').waitFor()
      return page
    }
    const close = async (page) => {
      await homePage.locator('#end').click()
      await waitFor(() => page.isClosed(), 'account change closes application')
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)
    }
    const message = async (page, pattern) => {
      await waitFor(
        async () => pattern.test(await page.locator('#message').innerText()),
        pattern.toString(),
      )
    }
    const fill = async (page) => {
      await page.locator('#scan').click()
      const selections = page.locator('#fields input')
      await selections.nth(3).waitFor()
      assert.equal(await selections.count(), 4)
      await selections.nth(3).uncheck()
      await homePage.evaluate(() => window.shortlist.setLanguage('en'))
      await page.getByRole('button', { name: 'Fill 3 fields' }).waitFor()
      assert.equal(await page.locator('html').getAttribute('lang'), 'en')
      assert.equal(await page.locator('#fields input:checked').count(), 3)
      assert.equal(
        await page.locator('aside').evaluate((node) => node.scrollWidth <= node.clientWidth),
        true,
      )
      assert.equal(
        await page.locator('aside').evaluate((node) => /[\u4e00-\u9fff]/.test(node.innerText)),
        false,
      )
      await homePage.evaluate(() => window.shortlist.setLanguage('zh-CN'))
      await page.getByRole('button', { name: '填入选中的 3 项' }).waitFor()
      assert.equal(await selections.nth(3).isChecked(), false)
      assert.equal(await site('document.querySelector("#full").value'), '')
      await page.locator('#fill').click()
      await message(page, /已填写 3 项/)
      assert.deepEqual(
        await site(
          `Array.from(document.querySelectorAll('input')).map(el=>el.type==='checkbox'?el.checked:el.value)`,
        ),
        ['Demo Student', email, '3.85', '', 'Existing', '', false],
      )
    }
    const review = async (page) => {
      await page.locator('#review').click()
      await page.locator('#confirm').waitFor()
      assert.equal(await page.locator('#commit').isDisabled(), true)
      await page.locator('#confirm').check()
      await page.locator('#commit:enabled').waitFor()
    }
    for (const invalid of [
      { url: 'https://www.hku.hk/x' },
      { url: base + '/payment' },
      { officialUrl: base + '/unverified' },
    ]) {
      assert.equal(
        await homePage.evaluate(async (edit) => {
          try {
            await window.shortlist.startApplication({ ...window.config, ...edit })
            return false
          } catch {
            return true
          }
        }, invalid),
        true,
      )
    }
    let page = await open()
    assert.equal(await page.evaluate(() => typeof window.shortlist), 'undefined')
    assert.deepEqual(
      await site(
        `[typeof window.shortlist,typeof process,typeof require,typeof window.applicationPanel,typeof ipcRenderer]`,
      ),
      Array(5).fill('undefined'),
    )
    assert.equal(
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().endsWith('/portal.html'),
        )
        const view = win.contentView.children[0].webContents
        const prefs = view.getLastWebPreferences()
        return (
          !view.session.isPersistent() &&
          view.session !== win.webContents.session &&
          prefs.sandbox &&
          prefs.contextIsolation &&
          !prefs.nodeIntegration
        )
      }),
      true,
    )
    console.log('PASS catalog, school origin, isolated temporary university view and unprivileged page')
    await site('document.querySelector("#fee").click()')
    await message(page, /付款/)
    await homePage.evaluate(() => window.shortlist.setLanguage('en'))
    await message(page, /Payments are disabled/)
    await page.getByRole('button', { name: 'Scan and fill' }).waitFor()
    assert.equal(await site('document.querySelector("#full").value'), '')
    await homePage.evaluate(() => window.shortlist.setLanguage('auto'))
    await message(page, /付款/)
    console.log('PASS language switch preserves the original site, field choices and safety notices')
    assert.equal(await site('window.calls.payment'), 0)
    await site('document.querySelector("#other").click()')
    for (const [url, body] of [
      ['/payment', 'x=1'],
      ['/draft', 'action=payNow'],
      ['https://www.hku.hk/other', 'x=1'],
    ]) {
      assert.equal(
        await site(
          `fetch(${JSON.stringify(url)},{method:'POST',body:${JSON.stringify(body)}}).then(()=>true,()=>false)`,
        ),
        false,
      )
    }
    assert.equal(await site('location.href'), request.url)
    assert.deepEqual((await state()).prompts, [])
    assert.deepEqual(await posts(), [])
    console.log('PASS payment button, URL, payment body, cross-school navigation and writes blocked')
    await fill(page)
    await page.locator('#review').click()
    await message(page, /未通过|必填|声明/)
    await site('document.querySelector("#declare").click()')
    await site('document.querySelector("#submitApplication").click()')
    await message(page, /核对递交/)
    assert.equal(await site('window.calls.submit'), 0)
    await site(
      'document.body.append(Object.assign(document.createElement("p"),{id:"charge",textContent:"Submitting authorizes automatic deduction of the application fee"}))',
    )
    await page.locator('#review').click()
    await message(page, /付款/)
    await site('document.getElementById("charge").remove()')
    await site("document.forms[0].method='GET'")
    await page.locator('#review').click()
    await message(page, /网址/)
    await site("document.forms[0].method='POST'")
    await review(page)
    await page.locator('#cancel').click()
    await message(page, /取消/)
    await review(page)
    await site('document.querySelector("#major").value="Manual"')
    await page.locator('#commit').click()
    await message(page, /变动|变化|过期/)
    assert.equal(await site('window.calls.submit'), 0)
    assert.deepEqual((await state()).prompts, [])
    console.log(
      'PASS actual selection, autofill, manual declaration, review cancellation and stale snapshot',
    )
    await review(page)
    await page.locator('#commit').click()
    await waitFor(async () => (await state()).prompts.length === 1, 'native cancellation')
    await message(page, /取消/)
    assert.deepEqual(await posts(), [])
    await review(page)
    await app.evaluate(() => {
      globalThis.fixture.accept = true
    })
    await page.locator('#commit').click()
    await waitFor(
      async () => (await site('document.querySelector("#receipt").textContent')) === 'Local receipt',
      'synthetic school POST',
    )
    assert.deepEqual(await posts(), [
      {
        url: base + '/submit',
        method: 'POST',
        data: {
          fullName: 'Demo Student',
          email,
          gpa: '3.85',
          major: 'Manual',
          university: 'Existing',
          declaration: 'on',
        },
      },
    ])
    const prompts = (await state()).prompts
    assert.deepEqual(
      prompts.map((p) => p.response),
      [0, 1],
    )
    for (const p of prompts) {
      assert.equal(p.defaultId, 0)
      assert.equal(p.cancelId, 0)
      assert.match(p.message, /递交/)
      assert.ok(p.detail.includes(program.name))
      assert.ok(p.detail.includes('www.cityu.edu.hk'))
      assert.ok(!p.detail.includes(email))
    }
    await site('document.querySelector("#submitApplication").click()')
    assert.equal(
      await site(`fetch('/submit',{method:'POST',body:'retry=1'}).then(()=>true,()=>false)`),
      false,
    )
    assert.equal(await site('window.calls.submit'), 2)
    assert.equal((await posts()).length, 1)
    assert.equal((await state()).prompts.length, 2)
    assert.deepEqual((await state()).external, [])
    assert.ok((await state()).requests.every((r) => new URL(r.url).origin === base))
    console.log(
      'PASS native cancel, explicit submit, exactly one synthetic POST, receipt, duplicate prevention',
    )
    await close(page)
    console.log('PASS sign-out closes the assistant window')
    page = await open()
    await app.evaluate(() => {
      globalThis.fixture.accept = true
    })
    await site('document.querySelector("#save").click()')
    await waitFor(async () => (await posts()).length === 2, 'manual draft POST')
    assert.deepEqual((await posts())[1], {
      url: base + '/save',
      method: 'POST',
      data: { stage: 'draft' },
    })
    const drafts = (await state()).prompts
    assert.equal(drafts.length, 3)
    assert.equal(drafts[2].defaultId, 0)
    assert.match(drafts[2].detail, /POST  www.cityu.edu.hk\/save/)
    assert.doesNotMatch(drafts[2].message, /递交/)
    await waitFor(
      async () => (await site('document.getElementById("draft")?.textContent')) === 'Local draft saved',
      'manually saved draft',
    )
    await close(page)
    console.log('PASS manual HTML form POST for an intermediate draft with per-request consent')
    page = await open()
    await fill(page)
    await site(
      'document.querySelector("#declare").click(); document.forms[0].replaceWith(document.forms[0].cloneNode(true))',
    )
    await review(page)
    await app.evaluate(() => {
      globalThis.fixture.accept = true
    })
    await page.locator('#commit').click()
    await waitFor(async () => (await posts()).length === 3, 'native form delivery')
    const final = (await posts())[2]
    assert.equal(final.method, 'POST')
    assert.equal(final.url, base + '/submit')
    assert.equal(final.data.fullName, 'Demo Student')
    assert.equal((await state()).prompts.length, 4)
    await close(page)
    console.log('PASS native HTML final submission via the exact reviewed endpoint')
    page = await open()
    await homePage.reload()
    await waitFor(() => page.isClosed(), 'main reload closes school')
    console.log('PASS workbench reload clears the ephemeral school view')
  } finally {
    if (app) await app.close()
    server.closeAllConnections()
    server.close()
    fs.rmSync(home, { recursive: true, force: true })
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
