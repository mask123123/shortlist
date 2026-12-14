const test = require('node:test')
const assert = require('node:assert/strict')
const {
  DEFAULT_URL,
  serviceUrl,
  sameOrigin,
  schoolUrl,
  portalRequestAllowed,
} = require('../src/policy.cjs')

test('the only HTTP service is the fixed loopback address', () => {
  assert.equal(serviceUrl(), DEFAULT_URL)
  assert.equal(
    serviceUrl('https://service.example.edu/shortlist'),
    'https://service.example.edu/shortlist',
  )
  for (const url of [
    'file:///tmp/app',
    'http://127.0.0.1:7777',
    'http://server.example/',
    'https://a:b@example.org',
    'https://example.org/?secret=1',
  ]) {
    assert.throws(() => serviceUrl(url))
  }
  assert.equal(sameOrigin('https://a.example.site', 'https://a.example'), false)
})

test('only official HTTPS university hosts on default ports are accepted', () => {
  for (const url of [
    'https://www.hku.hk/',
    'https://msba.hkust.edu.hk/',
    'https://nus.edu.sg/',
    'https://www.ntu.edu.sg/education',
  ]) {
    assert.ok(schoolUrl(url))
  }
  for (const url of [
    null,
    {},
    'http://www.hku.hk/',
    'https://www.hku.hk:9999/',
    'https://bad@www.hku.hk/',
    'https://www.hku.hk.evil.example/',
    'https://fakehku.hk/',
    'https://hku.hk/?url=https%3A%2F%2Ffoo.example',
    'file:///etc/hosts',
    'javascript:void(0)',
  ]) {
    assert.equal(schoolUrl(url), null)
  }
})

test('payment pages and submissions are blocked in the read-only portal', () => {
  for (const page of [
    'fee/payment',
    '%70ay',
    'payNow',
    '%2570ayment',
    'index?q=付款',
    'index#checkout',
    'deposit',
    'thirdparty/stripe',
  ]) {
    assert.equal(schoolUrl('https://www.hku.hk/' + page), null)
  }
  const url = 'https://www.hku.hk/admission'
  assert.equal(portalRequestAllowed({ url, method: 'GET' }, 'hku.hk'), true)
  assert.equal(portalRequestAllowed({ url, method: 'GET' }, 'hkust.edu.hk'), false)
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal(portalRequestAllowed({ url, method }, 'hku.hk'), false)
  }
})

test('system locale fallback, language persistence and application-only translations', (ctx) => {
  const { createLanguage, languageFor } = require('../src/language.cjs')
  const fs = require('node:fs')
  const path = require('node:path')
  const home = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'shortlist-language-'))
  ctx.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const app = { getPath: () => home, getPreferredSystemLanguages: () => ['en-AU'] }
  for (const code of ['ZH', 'zh-Hans', 'zh-Hant-HK', 'zh_CN'])
    assert.equal(languageFor(code), 'zh-CN')
  for (const code of ['en', 'fr-FR', 'zhu', '']) assert.equal(languageFor(code), 'en')
  fs.writeFileSync(path.join(home, 'language.json'), 'malformed')
  const locale = createLanguage(app)
  assert.equal(locale.system, 'en')
  assert.equal(locale.t('复制邀请码'), 'Copy code')
  assert.equal(locale.t('未知值'), '未知值')
  assert.match(locale.t('已填写 1 项。另有 2 项已变化或无法填写。请检查右侧页面。'), /2 changed/)
  assert.throws(() => locale.set({ language: 'zh-CN' }))
  assert.equal(locale.set('zh-CN'), true)
  assert.equal(locale.set('zh-CN'), false)
  assert.equal(createLanguage(app).t('复制邀请码'), '复制邀请码')
  assert.equal(locale.set('auto'), true)
  assert.equal(createLanguage(app).current(), 'en')
})

test('only exact global directory links can open externally, never in the application portal', () => {
  const { directoryUrl } = require('../src/policy.cjs')
  for (const row of require('../../server/catalog/masters.json')) {
    for (const raw of [row.url, row.source]) assert.ok(directoryUrl(new URL(raw).href), row.slug)
  }
  const link = require('../../server/catalog/masters.json').find(
    (row) => row.domain === 'mit.edu',
  ).url
  assert.equal(directoryUrl(link).href, new URL(link).href)
  assert.equal(schoolUrl(link), null)
  assert.equal(directoryUrl(link + '?next=payment'), null)
  assert.equal(directoryUrl('https://mit.edu/unlisted'), null)
  assert.equal(directoryUrl('https://mit.edu.example.org/'), null)
})
