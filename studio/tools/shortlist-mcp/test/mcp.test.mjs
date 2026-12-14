import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { configuration } from '../adapter.mjs'
import { connect, fixture } from './helpers.mjs'

test('only explicit local destination and granted tokens', () => {
  assert.throws(() => configuration({}))
  const env = { SHORTLIST_MCP_TOKEN: 'slm_' + 'a'.repeat(43) }
  assert.equal(configuration(env).port, 18379)
  assert.equal(configuration({ ...env, SHORTLIST_MCP_PORT: '18377' }).port, 18377)
  for (const port of ['18378', 'http://localhost:18379', '443', '18379@outside.example', '']) {
    assert.throws(() => configuration({ ...env, SHORTLIST_MCP_PORT: port }))
  }
})

test(
  'real stdio MCP handshake, scoped tools, writes, audit and revocation',
  { timeout: 30000 },
  async (t) => {
    const { port, origin, invite } = await fixture(t)
    const api = origin + '/api/v1/'
    const register = await fetch(api + 'auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: randomUUID() + '@example.com',
        password: randomUUID(),
        invite_code: invite,
      }),
    })
    assert.equal(register.status, 200)
    // This is the synthetic registration response. The adapter receives only a delegated token.
    const cookie = register.headers.get('set-cookie').split(';')[0]
    async function issue(grants) {
      const r = await fetch(api + 'integrations', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify(grants),
      })
      assert.equal(r.status, 200)
      return r.json()
    }
    const readOnly = await issue({})
    const reader = await connect(t, port, readOnly.token)
    const names = async (client) => (await client.listTools()).tools.map((item) => item.name).sort()
    assert.deepEqual(await names(reader), ['list_favorites', 'search_programs', 'summary'])
    const results = async (client, name, args = {}) => {
      const response = await client.callTool({ name, arguments: args })
      assert.ok(!response.isError)
      return JSON.parse(response.content[0].text)
    }
    assert.deepEqual(await results(reader, 'summary'), { favorites: 0, pending_tasks: 0 })
    const { programs } = await results(reader, 'search_programs', { query: 'hkust-msba' })
    assert.equal(programs.length, 1)
    const writable = await issue({ favorite_write: true, task_write: true })
    const writer = await connect(t, port, writable.token)
    assert.deepEqual(await names(writer), [
      'add_favorite',
      'create_task',
      'list_favorites',
      'search_programs',
      'summary',
    ])
    assert.equal((await results(writer, 'add_favorite', { slug: programs[0].slug })).saved, true)
    assert.equal(
      (await results(writer, 'create_task', { title: 'Synthetic reminder', due_date: '2027-02-01' }))
        .created,
      true,
    )
    assert.deepEqual(await results(reader, 'summary'), { favorites: 1, pending_tasks: 1 })
    const invalid = await writer.callTool({
      name: 'create_task',
      arguments: { title: 'Invalid', url: 'https://example.com' },
    })
    assert.equal(invalid.isError, true)
    assert.equal(
      (await fetch(api + 'integrations/' + writable.grant.id, { method: 'DELETE', headers: { cookie } }))
        .status,
      200,
    )
    const denied = await writer.callTool({ name: 'create_task', arguments: { title: 'Blocked' } })
    assert.equal(denied.isError, true)
    const logs = await (await fetch(api + 'integrations', { headers: { cookie } })).json()
    assert.ok(logs.events.some((e) => e.result === 'revoked'))
    assert.ok(!JSON.stringify(logs).includes(writable.token))
  },
)
