// Explicit, local Docker integration test. No phone, real user, or external service.
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { apiOrigin, connect, Unauthenticated } from '../src/api.ts'
import { addDays, beijingDate } from '../src/domain.ts'

const origin = apiOrigin(process.env.TEST_URL || 'http://127.0.0.1:18379', true)
if (!['localhost', '127.0.0.1'].includes(new URL(origin).hostname)) throw new Error('Local testing only')
const invite_code = process.env.INVITE_CODE
if (!invite_code) throw new Error('Set INVITE_CODE for the isolated local Docker service.')
const email = 'mobile-' + randomUUID() + '@example.com'
const password = randomUUID()
const name = 'Mobile Test'
const slug = 'hkust-msba'
const date = addDays(beijingDate(), 1)
const client = connect(origin, fetch)

// The mobile app intentionally does not provide registration or onboarding.
let cookie = ''
async function fixture(route, method, data) {
  const response = await fetch(origin + '/api/v1' + route, {
    signal: AbortSignal.timeout(20000),
    method,
    redirect: 'error',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  if (!response.ok) throw new Error(route + ' returned ' + response.status)
  if (route === '/auth/register') {
    cookie = response.headers.get('set-cookie')?.split(';')[0]
    if (!cookie) throw new Error('Registration did not return a session cookie')
  }
  return response.json()
}

await fixture('/auth/register', 'POST', { email, password, name, invite_code })
try {
  await fixture('/profile', 'PUT', { onboarded: true })
  const user = await client.login(email, password)
  assert.equal(user.email, email)
  const first = await client.load()
  assert.equal(first.applications.length, 0)
  const p = first.programs.find((p) => p.slug === slug)
  assert.ok(p?.name && p.school && p.field && Array.isArray(p.match.checks))
  await client.favorite(slug, true)
  await client.addApplication(slug)
  const second = await client.load()
  assert.equal(second.programs.find((p) => p.slug === slug).favorite, true)
  const id = second.applications.find((app) => app.slug === slug).id
  await client.stage(id, 'preparing')
  if (process.env.SHORTLIST_LOCAL_PAIRING === '1') {
    // Consent happens in a separate Web session. Test only against the local advisor.
    const initial = await client.sharing()
    assert.ok(initial.local && !initial.linked)
    await fixture('/profile', 'PUT', {
      countries: ['Hong Kong'],
      fields: ['Business Analytics'],
      budget: 400000,
      budget_currency: 'HKD',
      gpa: 3.8,
      gpa_scale: 4,
      major: 'Math',
    })
    const { code } = await fixture('/sharing/local', 'POST', { command: 'LINK' })
    const preferences = ['countries', 'budget', 'fields', 'major', 'grades']
    await fixture('/sharing', 'POST', {
      code,
      consent: true,
      live: true,
      preferences,
      fields: { applications: [{ slug, stage: 'preparing' }] },
    })
    const shared = await client.sharing()
    assert.ok(shared.linked && shared.live)
    assert.deepEqual(shared.programs, [slug])
    assert.deepEqual(shared.preferences.sort(), preferences.sort())
    assert.match((await client.advisor('START')).reply, /HKD 400,000/)
    await fixture('/profile', 'PUT', { budget: 420000 })
    assert.match((await client.advisor('START')).reply, /HKD 420,000/)
    assert.match((await client.advisor('STATUS')).reply, /Preparing/)
    await client.stage(id, 'interview')
    assert.equal((await fixture('/applications', 'GET'))[0].status, 'interview')
    assert.match((await client.advisor('进度')).reply, /面试中/)
    await fixture('/applications/' + id, 'PATCH', { status: 'preparing' })
    await fixture('/sharing', 'DELETE')
    assert.equal((await client.sharing()).linked, false)
    console.log('Web, mobile and local advisor sharing passed.')
  }
  await client.addTask('核对材料', id, date)
  await fixture('/offers', 'POST', {
    application_id: id,
    deadline: date,
    deposit: 5000,
    currency: 'HKD',
  })
  await fixture('/recommenders', 'POST', { application_id: id, deadline: date, name: '测试老师' })
  const third = await client.load()
  assert.equal(third.applications[0].status, 'preparing')
  assert.equal(third.applications[0].tasks.length, 1)
  assert.equal(third.tasks[0].due_date, date)
  assert.equal(third.offers[0].currency, 'HKD')
  assert.equal(third.recommenders[0].name, '测试老师')
  for (const kind of ['offer', 'recommender', 'task']) {
    assert.ok(third.events.some((e) => e.kind === kind && e.date === date && e.application_id === id))
  }
  await client.toggleTask(third.tasks[0].id, true)
  await client.favorite(slug, false)
  const last = await client.load()
  assert.equal(last.programs.find((p) => p.slug === slug).favorite, false)
  assert.ok(last.tasks[0].done)
  assert.ok(last.events.some((e) => e.kind === 'task' && e.done))
  await client.logout()
  await assert.rejects(client.load(), Unauthenticated)
  console.log('Mobile client smoke test passed.')
} finally {
  await client.logout().catch(() => {})
  await fixture('/auth/logout', 'POST')
}
