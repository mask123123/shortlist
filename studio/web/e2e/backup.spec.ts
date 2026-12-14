import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

test.use({ screenshot: 'off', video: 'off', trace: 'off' })
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const press = (p: Page, name: string) => button(p, name).click()
const file = (name: string, data: string) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(data),
})
const pack = (buffer: Buffer) => ({ name: 'test.slbak', mimeType: 'application/octet-stream', buffer })
async function download(p: Page, start: () => Promise<void>) {
  const [saved] = await Promise.all([p.waitForEvent('download'), start()])
  return readFile(await saved.path())
}

test('本机加密备份仅为同一账号恢复原件，不上传、不重复、不接受损坏的包', async ({
  page: p,
  browser,
  baseURL,
}) => {
  const origin = new URL(baseURL || 'about:blank')
  const invite = process.env.INVITE_CODE
  if (!invite || !['localhost', '127.0.0.1'].includes(origin.hostname))
    throw Error('Use a local isolated server with INVITE_CODE')
  const email = 'backup-' + randomUUID() + '@example.com'
  const password = randomUUID()
  const passphrase = randomUUID()
  const previous = file('draft.txt', 'First original ' + randomUUID())
  const latest = file('revised.txt', 'Second original ' + randomUUID())
  let apiCalls = 0
  const pageErrors: string[] = []
  function monitor(page: Page) {
    page.on('request', (req) => {
      if (new URL(req.url()).pathname.startsWith('/api/v1/')) apiCalls++
    })
    page.on('pageerror', (e) => pageErrors.push(e.message))
  }
  async function enter(page: Page, account: string, register: boolean) {
    await page.goto(origin.origin)
    expect(new URL(page.url()).origin).toBe(origin.origin)
    if (register) {
      await press(page, '有邀请码？创建账号')
      await page.locator('[name="name"]').fill('Backup Test')
      await page.locator('[name="invite_code"]').fill(invite!)
    }
    await page.locator('[name="email"]').fill(account)
    await page.locator('[name="password"]').fill(password)
    await press(page, register ? '创建账号' : '登录')
    if (register) {
      await press(page, '直接填写档案')
      await press(page, '确认并开始选校')
    }
    await page
      .locator('nav')
      .getByRole('button', { name: /^材料库/ })
      .click()
    await expect(page.getByText('个人材料库', { exact: true })).toBeVisible()
  }
  async function restore(page: Page) {
    await press(page, '本机加密备份与恢复')
    await press(page, '恢复原件')
    await expect(page.getByLabel('选择备份包')).toBeEnabled()
  }
  async function verify(page: Page, bytes: Buffer, secret = passphrase) {
    await page.getByLabel('选择备份包').setInputFiles(pack(bytes))
    await page.getByLabel('备份密码', { exact: true }).fill(secret)
    await press(page, '解密并核验')
  }
  monitor(p)
  await enter(p, email, true)
  await p.getByLabel('导入材料', { exact: true }).setInputFiles(previous)
  await expect(p.locator('.pane')).toContainText('v1 · draft.txt')
  await p.getByLabel('保存新版本').setInputFiles(latest)
  await expect(p.locator('.pane')).toContainText('v2 · revised.txt')
  const count = apiCalls
  await press(p, '本机加密备份与恢复')
  const panel = p.locator('.sl-backup')
  await expect(panel).toContainText('已选 2 / 2 个版本')
  await press(p, '取消全选')
  await expect(button(p, '下载加密备份')).toBeDisabled()
  await press(p, '全选本机版本')
  await panel.getByLabel('备份密码', { exact: true }).fill(passphrase)
  await panel.getByLabel('确认备份密码').fill(passphrase)
  const bytes = await download(p, () => press(p, '下载加密备份'))
  expect(apiCalls).toBe(count)
  for (const plaintext of [
    previous.buffer,
    latest.buffer,
    previous.name,
    latest.name,
    email,
    passphrase,
  ]) {
    expect(bytes.includes(plaintext)).toBe(false)
  }

  const second = await browser.newPage()
  monitor(second)
  try {
    await enter(second, email, false)
    await expect(second.locator('.pane')).toContainText('v2 · revised.txt')
    const before = apiCalls
    await restore(second)
    const area = second.locator('.sl-backup')
    await verify(second, bytes, randomUUID())
    await expect(area.getByRole('alert')).toContainText('密码错误')
    const damaged = Buffer.from(bytes)
    damaged[damaged.length - 1] ^= 1
    await verify(second, damaged)
    await expect(area.getByRole('alert')).toContainText('完整性校验失败')
    await verify(second, bytes)
    await expect(area).toContainText('可恢复 2 份原件')
    await press(second, '确认恢复到本机')
    await expect(area.getByRole('status')).toContainText('已恢复 2 份原件')
    for (const input of [previous, latest]) {
      const row = second.locator('.list-entry').filter({ hasText: input.name })
      const saved = await download(second, () => row.getByRole('button', { name: '下载' }).click())
      expect(saved.equals(input.buffer)).toBe(true)
    }
    await verify(second, bytes)
    await expect(area).toContainText('可恢复 0 份原件')
    await expect(button(second, '确认恢复到本机')).toBeDisabled()
    expect(apiCalls).toBe(before)
  } finally {
    await second.close()
  }

  const other = await browser.newPage()
  monitor(other)
  try {
    await enter(other, 'other-' + randomUUID() + '@example.com', true)
    await restore(other)
    await verify(other, bytes)
    await expect(other.locator('.sl-backup').getByRole('alert')).toContainText('账号不匹配')
    await expect(button(other, '确认恢复到本机')).toHaveCount(0)
  } finally {
    await other.close()
  }
  expect(pageErrors).toEqual([])
})
