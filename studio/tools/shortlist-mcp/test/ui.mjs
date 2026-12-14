import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cpSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import { join, relative } from 'node:path'
import { app, connect, fixture, healthy } from './helpers.mjs'

const web = join(app, 'web')
const { chromium } = createRequire(join(web, 'package.json'))('@playwright/test')

test(
  'grant in browser, invoke MCP through Next, refresh the audit trail and revoke',
  { timeout: 60000 },
  async (t) => {
    const socket = createServer()
    socket.listen(0, '127.0.0.1')
    await once(socket, 'listening')
    const port = socket.address().port
    await new Promise((resolve) => socket.close(resolve))
    const ui = 'http://127.0.0.1:' + port
    const { origin, directory, invite } = await fixture(t, ui)
    const destination = join(directory, 'web')
    const copy = {
      recursive: true,
      filter: (file) => {
        const name = relative(web, file).replaceAll('\\', '/')
        return !/(?:^|\/)(?:\.env|\.runtime|\.local|\.review)|\.(?:db|sqlite|log|key|pem)$| \d+\./.test(
          name,
        )
      },
    }
    cpSync(join(web, '.next/standalone'), destination, copy)
    cpSync(join(web, '.next/static'), join(destination, '.next/static'), copy)
    cpSync(join(web, 'public'), join(destination, 'public'), copy)
    const next = spawn(process.execPath, ['server.js'], {
      cwd: destination,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: {
        PATH: process.env.PATH,
        HOME: directory,
        PORT: String(port),
        HOSTNAME: '127.0.0.1',
        API_ORIGIN: origin,
        NEXT_TELEMETRY_DISABLED: '1',
      },
    })
    t.after(async () => {
      if (next.exitCode === null && next.signalCode === null) {
        const done = once(next, 'exit')
        next.kill('SIGTERM')
        await done
      }
    })
    await healthy(ui)
    const browser = await chromium.launch({
      channel: process.env.SHORTLIST_TEST_BROWSER || 'chrome',
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    page.setDefaultTimeout(7000)
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === ui ? route.continue() : route.abort(),
    )
    await page.goto(ui)
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    await click('有邀请码？创建账号')
    for (const [name, value] of Object.entries({
      name: 'Example',
      email: randomUUID() + '@example.com',
      password: randomUUID(),
      invite_code: invite,
    })) {
      await page.locator('[name="' + name + '"]').fill(value)
    }
    await click('创建账号')
    await click('直接填写档案')
    await click('确认并开始选校')
    await click('设置')
    await click('新建授权')
    assert.equal(await page.getByLabel('允许新增待办').isChecked(), false)
    assert.equal(await page.getByLabel('允许新增收藏').isChecked(), false)
    await page.getByLabel('允许新增待办').check()
    await page.getByLabel('授权有效期').selectOption('1')
    await click('生成令牌')
    const token = await page.getByLabel('连接令牌', { exact: true }).inputValue()
    await click('完成')
    assert.equal(await page.getByLabel('连接令牌', { exact: true }).count(), 0)
    const client = await connect(t, port, token)
    const names = (await client.listTools()).tools.map((tool) => tool.name)
    assert.ok(names.includes('create_task') && !names.includes('add_favorite'))
    assert.ok(
      !(
        await client.callTool({
          name: 'create_task',
          arguments: { title: 'MCP synthetic task' },
        })
      ).isError,
    )
    await click('刷新连接')
    await page.locator('.connections summary').click()
    await page.getByText('#1 · 新增待办', { exact: true }).waitFor()
    await click('撤销连接 1')
    await click('确认撤销')
    await page.getByText('连接已撤销', { exact: true }).waitFor()
    assert.equal((await client.callTool({ name: 'summary', arguments: {} })).isError, true)
  },
)
