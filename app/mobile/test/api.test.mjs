import assert from 'node:assert/strict'
import test from 'node:test'
import { apiOrigin, connect, Unauthenticated } from '../src/api.ts'

const origin = apiOrigin('https://example.edu:443/')
const token = 'shortlist_session=' + 't'.repeat(43)
const success = (body, session = false) =>
  Response.json(body, { headers: session ? { 'Set-Cookie': token + '; HttpOnly; Path=/' } : {} })
const user = { id: 1, email: 'test@example.com', name: 'Test' }

test('Release requires HTTPS and development HTTP stays on loopback', () => {
  assert.equal(origin, 'https://example.edu')
  assert.equal(apiOrigin(undefined, true), 'http://127.0.0.1:18377')
  assert.equal(apiOrigin('http://localhost:18379/', true), 'http://localhost:18379')
  for (const value of [
    'http://192.168.1.2',
    'http://localhost.example.com',
    'http://127.1',
    'https://user:pass@example.com',
    'https://example.com/path',
    'https://example.com?next=test',
    'https://example.com#abc',
  ]) {
    assert.throws(() => apiOrigin(value, true))
  }
  assert.throws(() => apiOrigin('http://127.0.0.1:18377'))
  assert.throws(() => apiOrigin(undefined))
})
test('Request sessions are scoped, never persisted, and cleared by logout', async () => {
  let calls = 0
  const client = connect(origin, async (url, init) => {
    calls++
    assert.ok(url.startsWith(origin + '/api/v1/'))
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'omit')
    if (url.endsWith('/auth/login')) {
      assert.equal(init.headers.Cookie, undefined)
      return success(user, true)
    }
    assert.equal(init.headers.Cookie, token)
    if (url.endsWith('/auth/me')) return success(user)
    if (url.endsWith('/profile')) return success({ onboarded: true, name: 'Profile' })
    return success([])
  })
  await assert.rejects(client.load(), Unauthenticated)
  assert.equal(calls, 0)
  assert.equal((await client.login(user.email, 'example')).name, 'Profile')
  await client.load()
  await assert.rejects(client.favorite('../auth/me', true), /路径无效/)
  await client.logout()
  await assert.rejects(client.toggleTask(1, true), Unauthenticated)
  assert.equal(calls, 10)
})
test('Login rejects invalid sessions, unexpected origins and echoed credentials', async () => {
  for (const response of [
    success(user),
    { url: 'https://other.invalid' },
    { redirected: true },
    Response.json({ detail: 'secret' }, { status: 401 }),
  ]) {
    const client = connect(origin, async () => response)
    await assert.rejects(client.login(user.email, 'secret'), (e) => !e.message.includes('secret'))
    await assert.rejects(client.load(), Unauthenticated)
  }
})
test('An unfinished profile cannot open the workspace', async () => {
  let revoked = false
  const client = connect(origin, async (url) => {
    if (url.endsWith('/auth/logout')) revoked = true
    if (url.endsWith('/profile')) return success({ onboarded: false })
    return success(user, true)
  })
  await assert.rejects(client.login(user.email, 'example'), /建档/)
  assert.equal(revoked, true)
  await assert.rejects(client.load(), Unauthenticated)
})
test('An expired session prevents further writes', async () => {
  const client = connect(origin, async (url) => {
    if (url.endsWith('/profile')) return success({ onboarded: true })
    if (url.includes('/auth/')) return success(user, true)
    return Response.json({ detail: 'expired' }, { status: 401 })
  })
  await client.login(user.email, 'example')
  await assert.rejects(client.toggleTask(1, true), /已失效/)
  await assert.rejects(client.stage(1, 'draft'), /请重新登录/)
})

test('QS catalog is session-scoped, encodes search terms and uses shared saved programs', async () => {
  const qs = { slug: 'qs-mock', name: 'Data Science', domain: 'example.edu', degree: 'MSc' }
  const calls = []
  let saved = false
  const client = connect(origin, async (url, init) => {
    if (url.endsWith('/auth/login')) return success(user, true)
    assert.equal(init.headers.Cookie, token)
    const parsed = new URL(url)
    if (parsed.pathname.endsWith('/auth/me')) return success(user)
    if (parsed.pathname.endsWith('/profile')) return success({ onboarded: true })
    if (parsed.pathname.endsWith('/favorites/qs-mock')) {
      calls.push(init.method)
      saved = init.method === 'PUT'
      return success({ ok: true })
    }
    if (parsed.pathname.endsWith('/qs/schools')) return success({ edition: 2027, schools: [], total: 1 })
    if (parsed.pathname.endsWith('/qs/programs')) {
      calls.push(parsed)
      return success({ total: 1, items: [qs] })
    }
    if (parsed.pathname.endsWith('/programs')) return success(saved ? [{ ...qs, favorite: true }] : [])
    return success([])
  })
  await assert.rejects(client.worldDegrees('MIT', 0), Unauthenticated)
  await client.login(user.email, 'example')
  assert.equal((await client.worldSchools()).edition, 2027)
  const query = '数据科学 #1 &limit=999 + /?'
  const { items } = await client.worldDegrees(query, 20, 'example.edu')
  assert.deepEqual(items, [qs])
  const first = calls.shift()
  assert.equal(first.pathname, '/api/v1/qs/programs')
  assert.equal(first.hash, '')
  assert.deepEqual(Object.fromEntries(first.searchParams), {
    q: query,
    offset: '20',
    limit: '20',
    domain: 'example.edu',
  })
  await client.worldDegrees('x'.repeat(130), -1)
  const second = calls.shift()
  assert.equal(second.searchParams.get('q').length, 120)
  assert.equal(second.searchParams.get('offset'), '0')
  await client.favorite(qs.slug, true)
  assert.equal((await client.load()).programs[0].favorite, true)
  await client.favorite(qs.slug, false)
  assert.deepEqual((await client.load()).programs, [])
  assert.deepEqual(calls, ['PUT', 'DELETE'])
})
