const test = require('node:test')
const assert = require('node:assert/strict')
const { schoolUrl, portalRequestAllowed } = require('../src/policy.cjs')
const { inspectRequest } = require('../src/portal-policy.cjs')

// In-memory request metadata only. No URL is opened and no file is read.
const root = 'hku.hk'
const origin = 'https://fixture.hku.hk'
const bytes = (text) => ({ bytes: Buffer.from(text) })
const file = { file: '/fixture/not-a-real-file.pdf', filePath: '/fixture/not-a-real-file.pdf' }
const request = (options = {}) => ({
  method: 'GET',
  resourceType: 'mainFrame',
  url: origin + '/application',
  ...options,
})
const post = (data, options = {}) =>
  inspectRequest(
    request({
      method: 'POST',
      uploadData: typeof data === 'string' ? [bytes(data)] : data,
      ...options,
    }),
    root,
  )
const route = (path) => inspectRequest(request({ url: origin + path }), root)

test('reads only secure same-school pages and assets, never unknown transports', () => {
  for (const resourceType of [
    'mainFrame',
    'stylesheet',
    'script',
    'image',
    'xhr',
    'media',
    'font',
    'other',
  ]) {
    assert.equal(inspectRequest(request({ resourceType }), root), 'read')
  }
  assert.equal(route('/application-fee-waiver'), 'read')
  assert.equal(route('/course?payload=example'), 'read')
  assert.equal(inspectRequest(request({ method: 'HEAD' }), root), 'read')
  assert.equal(inspectRequest(request({ method: 'OPTIONS', resourceType: 'xhr' }), root), 'read')
  assert.equal(inspectRequest(request(), null), 'deny')
  assert.equal(inspectRequest(null, root), 'deny')
  assert.equal(inspectRequest(request(), 'cuhk.edu.hk'), 'deny')
  for (const resourceType of [
    'ping',
    'cspReport',
    'webSocket',
    'subFrame',
    'object',
    'anything',
    undefined,
  ]) {
    assert.equal(inspectRequest(request({ resourceType }), root), 'deny')
    assert.equal(post('name=demo', { resourceType }), 'deny')
  }
  for (const url of [
    'http://fixture.hku.hk/',
    'https://fixture.hku.hk:8443/',
    'https://a@fixture.hku.hk/',
    'https://fixture.hku.hk.evil.invalid/',
    'https://nus.edu.sg/',
    'wss://fixture.hku.hk/app',
    'javascript:alert(0)',
    'https:///fixture.hku.hk/',
  ]) {
    assert.equal(inspectRequest(request({ url }), root), 'deny')
    assert.equal(post('a=b', { url }), 'deny')
  }
  assert.equal(inspectRequest(request({ uploadData: [bytes('name=demo')] }), root), 'deny')
  assert.equal(post('a=b', { initiatorOrigin: 'https://thirdparty.example.invalid' }), 'deny')
  assert.equal(post('a=b', { initiatorOrigin: 'https://www.hku.hk' }), 'write')
  assert.equal(post('a=b', { method: 'DELETE' }), 'deny')
  assert.equal(route('/draft?_method=DELETE'), 'deny')
  assert.equal(post('a=b', { resourceType: 'script' }), 'deny')
})

test('all writes and explicit GET actions require native approval', () => {
  for (const method of ['POST', 'PUT', 'PATCH']) {
    for (const resourceType of ['mainFrame', 'xhr']) {
      assert.equal(post('email=sample%40example.invalid&name=Demo', { method, resourceType }), 'write')
    }
  }
  assert.equal(post(undefined), 'write')
  assert.equal(post([]), 'write')
  for (const path of [
    '/submit',
    '/api/submitApplication.do?id=2',
    '/admission?action=%2573ubmit',
    '/finalize',
    '/申请/提交申请',
    '/offer/accept',
    '/form?action=confirmSubmission',
  ]) {
    assert.equal(route(path), 'write', path)
  }
  assert.equal(inspectRequest(request({ url: origin + '/submit', resourceType: 'image' }), root), 'deny')
  assert.equal(portalRequestAllowed(request({ method: 'POST' }), root), false)
})

test('ordinary login, form, waiver and structured save requests can be reviewed', () => {
  for (const body of [
    'username=demo&password=p%25test%21&csrf=abc123&next=%2Faccount',
    'firstName=Test&lastName=Pan&phone=00000',
    'returnUrl=next.aspx&action=save',
    'feeWaiver=yes&applicationFeeWaiver=accepted',
    'returnURL=https%3A%2F%2Flogin.hku.hk%2Fdone',
    'institution=sample&degree=BA&essay=First%0ASecond',
    JSON.stringify({ action: 'save', profile: { name: 'Demo', scores: [6, 7, 8] }, feeWaiver: true }),
    JSON.stringify([{ op: 'replace', path: '/degree', value: 'MSc' }]),
    [bytes('name=Dem'), bytes('o&submit=1')],
  ])
    assert.equal(post(body), 'write', String(body))
})

test('denies purchase and redirect URLs even with nested escapes', () => {
  for (const path of [
    '/%2570%2561%2579',
    '/action?next=%252F%252Fother.invalid',
    '/continue?redirect=%5C%5Cother.invalid',
    '/action?next=javascript%253Aalert(1)',
    '/do?go=%252570ayment',
    '/do?url=https%3A%2F%2Fother.invalid',
    '/application/%ef%bd%90%ef%bd%81%ef%bd%99',
    '/check-out',
    '/p%61yFee',
    '/tuition/settle_fee',
    '/step#支付',
    '/do?go=繳費',
    '/action?mode=付费',
    '/step?go=charge',
    '/card%5Bnumber%5D',
    '/%E0%A4%2',
    '/do?value=%2525252570ay',
    '/deposit',
    '/apple-pay',
    '/redirect?go=data%3Atext',
  ]) {
    assert.equal(schoolUrl(origin + path, root), null, path)
    assert.equal(route(path), 'deny', path)
    assert.equal(post('ok=1', { url: origin + path }), 'deny', path)
  }
})

test('inspects form fields, nested JSON, split byte chunks, card metadata and redirects', () => {
  for (const body of [
    'action=pay',
    'mode=缴纳申请费',
    'button=paydollar',
    'action=paywithcard',
    'pan=placeholder',
    'card[type]=Credit',
    '{"action":"pay","action":"save"}',
    '{"encryptedPayload":"opaque"}',
    'action=pay%4Dent',
    'action=%2570ay',
    'action=付%E6%AC%BE',
    'c%61rd_no=test',
    'x=abc&cc-exp-month=01',
    'cc-csc=test',
    'cvv2=test',
    'account%5BcreditCard%5D=test',
    'pay%255Fnow=1',
    'action=%26%23x70%3Bay',
    'action=pay%E2%80%8Bment',
    'card[holder]=placeholder',
    'return_url=%252F%252Felsewhere.invalid',
    'redirect=https%3A%2F%2Fforeign.invalid',
    'next=javascript%3Aalert%281%29',
    'redirect=%255C%255Cexternal.invalid',
    '_method=DELETE',
    JSON.stringify({ body: { submit: [{ paymentMethod: 'saved' }] } }),
    JSON.stringify({ action: 'PayPal' }),
    JSON.stringify({ card: { number: 'placeholder' } }),
    JSON.stringify({ returnUrl: 'https://elsewhere.invalid/form' }),
    '{"go":"\\u0070ay"}',
    '{"key":"%255Cu0070ay"}',
    [bytes('do=check'), bytes('out')],
  ])
    assert.equal(post(body), 'deny', String(body))
})

test('allows browser multipart file references without opening files or trusting opaque parts', () => {
  const boundary = '------WebKitFormBoundaryU1xr91qZaA03'
  const prefix = (name) =>
    bytes(
      boundary +
        '\r\nContent-Disposition: form-data; name="note"\r\n\r\nDraft\r\n' +
        boundary +
        '\r\nContent-Disposition: form-data; name="' +
        name +
        '"; filename="essay.pdf"\r\nContent-Type: application/pdf\r\n\r\n',
    )
  const suffix = bytes('\r\n' + boundary + '--\r\n')
  const card = bytes(
    '\r\n' + boundary + '\r\nContent-Disposition: form-data; name="cc-number"\r\n\r\ntest',
  )
  assert.equal(post([prefix('document'), file, suffix]), 'write')
  assert.equal(post([prefix('document'), file, card, suffix]), 'deny')
  assert.equal(post([prefix('credit_card'), file, suffix]), 'deny')
  assert.equal(post([prefix('document'), bytes('opaque'), suffix]), 'deny')
  assert.equal(post([prefix('document'), file]), 'deny')
  assert.equal(post([prefix('document'), file, file, suffix]), 'deny')
  assert.equal(post([file]), 'deny')
})

test('malformed, unsupported and oversized uploads fail closed', () => {
  for (const body of [
    'opaque',
    '{"bad":}',
    '[',
    'null',
    '<xml/>',
    'a=\0',
    'x=%00',
    [{ blobUUID: 'opaque' }],
    [{}],
    null,
    [bytes([255, 0, 253])],
    [bytes('a=b'), { file: 'fake' }],
    [bytes('a=b'), { bytes: 'bad' }],
    [bytes(Buffer.alloc(2 * 1024 * 1024 + 1, 65))],
    Array(257).fill(bytes('a')),
    '['.repeat(25) + ']'.repeat(25),
  ])
    assert.equal(post(body), 'deny')
})
