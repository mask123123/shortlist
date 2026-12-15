const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { _electron } = require('playwright-core')
const { portalFields } = require('../src/portal-fields.cjs')
const home = fs.mkdtempSync(path.resolve(__dirname, '../.test-'))
const profile = {
  name: 'Example Student',
  email: 'student@example.invalid',
  university: 'Example University',
  degree: 'Bachelor of Science',
  major: 'Data Analysis',
  graduation_year: 2028,
  graduation_month: 6,
  gpa: 3.6,
  gpa_scale: 4,
  ielts: 7,
  ielts_speaking: 6.5,
  ielts_date: '2026-05-04',
  work_months: 0,
}
let app, page
before(async () => {
  app = await _electron.launch({
    executablePath: require('electron'),
    args: [path.join(__dirname, 'portal-fields-fixture.cjs'), '--use-mock-keychain'],
    env: { ...process.env, SHORTLIST_TEST_HOME: home },
  })
  page = await app.firstWindow()
  await page.waitForURL((url) => url.protocol === 'data:', { timeout: 5000 })
})
after(async () => {
  try {
    await app?.close()
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
const set = (html) =>
  page.evaluate((markup) => {
    document.body.innerHTML = markup
  }, html)
const run = (mode, payload) =>
  app.evaluate(
    ({ BrowserWindow }, code) =>
      BrowserWindow.getAllWindows()[0].webContents.executeJavaScriptInIsolatedWorld(1046, [
        { code },
      ]),
    '(' +
      portalFields.toString() +
      ')(' +
      JSON.stringify(mode) +
      ',' +
      JSON.stringify(payload) +
      ')',
  )
const scan = () => run('scan', { profile })
const fill = (fields) => run('fill', { profile, fields })

test('isolated preview, approved fields only, native changes, no form submission', async () => {
  await set(`<form>
 <label>Full name *<input id="fullName" required></label>
 <label for="x">Email Address</label><input type="email" id="x">
 <input type="text" name="university" value="Existing institution">
 <label>Major <input name="major"></label>
 <label>Student number <input required></label>
 <input type=submit></form>`)
  await page.evaluate(() => {
    window.events = []
    for (const event of ['input', 'change', 'submit'])
      document.querySelector('form').addEventListener(event, (e) => {
        e.preventDefault()
        window.events.push(e.type)
      })
  })
  const preview = await scan()
  assert.deepEqual(
    preview.fields.map((x) => x.key),
    ['name', 'email', 'major'],
  )
  assert.deepEqual(preview.missing, ['Full name *', 'Student number'])
  assert.equal(JSON.stringify(preview).includes('Existing institution'), false)
  assert.equal(
    await page.evaluate(() => window[Symbol.for('shortlist.portal.pending')] === undefined),
    true,
  )
  assert.deepEqual(await page.evaluate(() => window.events), [])
  const selected = preview.fields.slice(0, 2)
  assert.equal((await fill(selected)).filled, 2)
  assert.deepEqual(
    await page.locator('input').evaluateAll((els) => els.map((el) => el.value).slice(0, 4)),
    [profile.name, profile.email, 'Existing institution', ''],
  )
  assert.deepEqual(await page.evaluate(() => window.events), ['input', 'change', 'input', 'change'])
  assert.ok((await fill(selected)).blocked)
})

test('English and Chinese labels, select labels, score context and numerical zero', async () => {
  await set(`<label>就讀院校 <input></label>
 <label>学位<select><option value="">请选择</option><option value="BS">Bachelor of Science</option></select></label>
 <label>毕业年份<input type="number" min="2020" max="2030"></label>
 <label>Graduation month<select><option value="">Select</option><option value="06">June</option></select></label>
 <label>GPA<input type=number step=0.01></label>
 <input name="gpa_scale">
 <fieldset><legend>IELTS</legend><label>Overall Band Score<input></label><label>Speaking<input></label><label>Test Date<input type=date></label></fieldset>
 <label>Full-time work experience (months)<input type=number></label>`)
  const { fields } = await scan()
  assert.deepEqual(
    fields.map((f) => f.key),
    [
      'university',
      'degree',
      'graduation_year',
      'graduation_month',
      'gpa',
      'gpa_scale',
      'ielts',
      'ielts_speaking',
      'ielts_date',
      'work_months',
    ],
  )
  assert.equal((await fill(fields)).filled, fields.length)
  assert.deepEqual(
    await page.locator('input,select').evaluateAll((els) => els.map((el) => el.value)),
    [profile.university, 'BS', '2028', '06', '3.6', '4', '7', '6.5', '2026-05-04', '0'],
  )
})

test('skip secrets, third parties, partial names, disabled and hidden controls, consent and incompatible inputs', async () => {
  await set(`<form>
 <input type="hidden" name=email>
 <input name=email style="display:none">
 <input name=email style="position:absolute;left:-10000px">
 <input name=email style="opacity:0">
 <input name=email aria-hidden=true>
 <input name=major readonly>
 <fieldset disabled><input name=major></fieldset>
 <label>First name<input name=name></label>
 <label>Full name<input name=lastName></label>
 <label>姓名<input name=recommenderName></label>
 <fieldset><legend>推荐人信息</legend><label>电子邮箱<input name=email></label></fieldset>
 <label>Personal email<input name=university></label>
 <input name=email autocomplete="username">
 <input name=email maxlength="2">
 <input name=graduationYear min=2030 type=number>
 <input name=email pattern="[0-9]+">
 <input name=degree type=checkbox>
 <input name=name type=file>
 <label>声明<input name=name></label>
 <select name=major><option value=""></option><option value="1">Data Analysis</option><option value="2">Data Analysis</option></select>
 </form><form><label>Email<input type=email></label><input type=password value="fixture"></form>`)
  assert.deepEqual((await scan()).fields, [])
})

test('reject tampered or stale field previews, replaced options, late user edits and changed form actions', async () => {
  await set(`<form>
 <input name=name><input name=email><input name=major><input name=university><input name=gpa>
 <select name=graduationMonth><option value="">Choose</option><option value="06">June</option></select></form>
 <form><input name=degree></form>`)
  const { fields } = await scan()
  assert.equal(fields.length, 7)
  fields[0].value = 'another person'
  fields[1].key = 'name'
  await page.evaluate(() => {
    const el = document.querySelector('[name=major]')
    el.replaceWith(el.cloneNode())
    document.querySelector('[name=university]').value = 'Edited institution'
    document.querySelector('[name=gpa]').setAttribute('aria-label', 'Other GPA')
    document.querySelector('option[value="06"]').value = 'other'
    document.forms[1].action = 'about:blank'
  })
  const result = await fill(fields)
  assert.equal(result.filled, 0)
  assert.equal(result.skipped, fields.length)
  assert.equal(await page.locator('[name=university]').inputValue(), 'Edited institution')
})

test('stale and duplicate requests, live page mutations and payment forms', async () => {
  await set('<form><input name=name><input name=email></form>')
  const old = await scan()
  await scan()
  assert.equal((await fill(old.fields)).filled, 0)
  const { fields } = await scan()
  await page.evaluate(() => {
    document.querySelector('input').oninput = () => {
      document.querySelector('[name=email]').value = 'Manual'
    }
  })
  const result = await fill([fields[0], fields[0], fields[1]])
  assert.equal(result.filled, 1)
  assert.equal(result.skipped, 2)
  assert.equal(await page.locator('[name=email]').inputValue(), 'Manual')
  await set('<form><label>Email<input name=email></label><input autocomplete="cc-number"></form>')
  assert.ok((await scan()).blocked)
  await set('<form><input name=name><label>信用卡號<input></label></form>')
  assert.ok((await scan()).blocked)
})

test('respect applicant sections, manual clearing and fields without labels', async () => {
  await set(`<form><h2>Applicant</h2><label>Full Name<input name=name></label>
 <input name=email>
 <h2>References</h2><div><input name=email></div><div><input name=name></div>
 <h2>IELTS</h2><input><input name=reading>
 </form>`)
  const { fields } = await scan()
  assert.deepEqual(
    fields.map((f) => f.key),
    ['name', 'email'],
  )
  const name = page.locator('input[name=name]').first()
  await name.fill('Edited')
  await name.fill('')
  assert.equal((await fill(fields)).filled, 1)
  assert.equal(await name.inputValue(), '')
  assert.equal(await page.locator('input[name=email]').first().inputValue(), profile.email)
})
