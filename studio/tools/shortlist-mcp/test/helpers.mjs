import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

export const app = resolve(import.meta.dirname, '../../..')

export async function healthy(origin) {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(origin + '/api/v1/health', {
        signal: AbortSignal.timeout(1000),
        redirect: 'error',
      })
      if (r.status === 200 && (await r.json()).ok) return
    } catch {}
    await pause(125)
  }
  throw Error('Isolated service failed to start')
}

export async function fixture(t, originOfUI = '') {
  const directory = mkdtempSync(resolve(tmpdir(), 'shortlist-mcp-'))
  const backend = spawn(
    resolve(app, 'server/.venv/bin/python'),
    ['-B', resolve(import.meta.dirname, 'backend.py')],
    {
      cwd: directory,
      stdio: ['pipe', 'pipe', 'inherit'],
      env: {
        PATH: process.env.PATH,
        HOME: directory,
        ALLOWED_ORIGINS: originOfUI,
      },
    },
  )
  t.after(async () => {
    if (backend.exitCode === null && backend.signalCode === null) {
      const exited = once(backend, 'exit')
      backend.stdin.end()
      await exited
    }
    rmSync(directory, { recursive: true, force: true })
  })
  const [info] = await once(backend.stdout, 'data', {
    signal: AbortSignal.timeout(15000),
  })
  const [port, invite] = String(info).trim().split(' ')
  const origin = 'http://127.0.0.1:' + port
  await healthy(origin)
  return { directory, port, origin, invite }
}

export async function connect(t, port, token) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve(import.meta.dirname, 'fixture.mjs')],
    env: { SHORTLIST_MCP_TOKEN: token, TEST_PORT: String(port) },
  })
  const client = new Client({ name: 'shortlist-test', version: '1.0' })
  await client.connect(transport)
  t.after(() => client.close())
  return client
}
