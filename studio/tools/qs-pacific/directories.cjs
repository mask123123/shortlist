// Use only the public catalogue's visible controls, without sessions or direct backend calls.
const { chromium } = require(
  require.resolve('playwright', { paths: [require('node:path').resolve(__dirname, '../../web')] }),
)
const path = require('node:path')
const fs = require('node:fs')
const directory = path.resolve(__dirname, '../../.runtime/qs-pacific')
const agent = 'ShortlistCatalog/1.0'
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function save(key, items) {
  fs.writeFileSync(path.join(directory, key + '.json'), JSON.stringify(items, null, 2))
}

async function nus(page, source) {
  await page.locator('a.programme-title-link:visible').first().waitFor()
  for (const mode of ["Master's by Coursework", "Master's by Research"]) {
    await page.locator('.label-text:visible').filter({ hasText: mode }).first().click()
    await page
      .locator('.chip-value')
      .filter({ hasText: mode })
      .first()
      .waitFor({ state: 'attached' })
    await delay(1500)
  }
  const results = []
  for (let i = 1; i <= 40; i++) {
    const entries = await page.locator('a.programme-title-link:visible').evaluateAll((rows) =>
      rows.map((a) => ({
        name: a.querySelector('h2.programme-title').innerText.trim(),
        url: a.href,
      })),
    )
    if (!entries.length || entries.some((entry) => results.some((r) => r.url === entry.url)))
      throw Error('Page did not advance')
    for (const item of entries) results.push({ ...item, source, fetched: new Date().toISOString() })
    save('nus', results)
    console.log('NUS', i, results.length, entries[0].name)
    const next = page.locator('.pagination-container:visible button.arrow-button').last()
    if (!(await next.count()) || (await next.isDisabled())) return
    await next.click()
    await page
      .locator('.pagination-container:visible .active-page')
      .filter({ hasText: new RegExp('^' + (i + 1) + '$') })
      .first()
      .waitFor({ timeout: 12000 })
    await delay(1400)
  }
}

async function anu(page, source) {
  await page.locator('#search-box').fill('Master')
  await page.locator('#btnSearchCatalogue').click()
  const expand = page.locator('a[data-template="program-template"][sortshowall="false"]:visible')
  await expand.first().waitFor()
  for (let i = 0; i < 4 && (await expand.count()); i++) {
    await expand.first().click()
    await delay(1800)
  }
  const rows = await page.locator('tr:visible').evaluateAll((trs) =>
    trs.flatMap((tr) => {
      const a = tr.querySelector('td:nth-child(2) a[href*="/2027/program/"]')
      if (!a) return []
      return [
        {
          name: a.innerText.trim(),
          url: a.href,
          career: tr.querySelector('td:nth-child(4)')?.innerText.trim(),
        },
      ]
    }),
  )
  if (!rows.length) throw Error('No 2027 programs visible')
  console.log('ANU', rows.length)
  save(
    'anu',
    rows.map((row) => ({ ...row, source, fetched: new Date().toISOString() })),
  )
}

async function run() {
  fs.mkdirSync(directory, { recursive: true })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    for (const [key, source, collect] of [
      ['anu', 'https://programsandcourses.anu.edu.au/catalogue', anu],
      ['nus', 'https://study.nus.edu.sg/programme', nus],
    ]) {
      if (process.argv[2] && process.argv[2] !== key) continue
      const page = await browser.newPage({ userAgent: agent, serviceWorkers: 'block' })
      const host = new URL(source).hostname
      await page.route('**/*', (route) => {
        const target = new URL(route.request().url())
        if (
          target.hostname !== host ||
          ['image', 'media', 'font'].includes(route.request().resourceType()) ||
          /login|register|password|captcha|_incapsula|\/news/i.test(target.pathname)
        )
          return route.abort()
        return route.continue()
      })
      try {
        const response = await page.goto('https://' + host + '/robots.txt')
        if (!response.ok()) throw Error('robots unavailable')
        const rules = (await response.text()).split('\n').filter((line) => /^disallow:/i.test(line))
        if (rules.some((r) => !/login|forgotpassword|register|checkpassword|news/i.test(r)))
          throw Error('Review changed robots rules')
        await page.goto(source, { waitUntil: 'domcontentloaded' })
        await collect(page, source)
      } finally {
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
}

run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
