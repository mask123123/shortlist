import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test.use({ screenshot: 'off', video: 'off', trace: 'off' })

test('Language persists across restarts and tabs without rewriting typed or imported content', async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL || 'about:blank')
  const invite = process.env.INVITE_CODE
  if (!invite || !['localhost', '127.0.0.1'].includes(origin.hostname))
    throw Error('Use an isolated local server')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const language = page.locator('.language-picker select').first()
  const html = page.locator('html')
  await page.goto('/')
  await expect(page.locator('.auth')).toBeVisible()
  await expect(html).toHaveAttribute('lang', 'zh-CN')
  const email = 'switch-' + randomUUID() + '@example.com'
  await page.locator('[name=email]').fill(email)
  await language.selectOption('en')
  await expect(html).toHaveAttribute('lang', 'en')
  await expect(page.locator('[name=email]')).toHaveValue(email)
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Language' })).toHaveValue('en')
  await click('Have an invite? Create an account')
  for (const [name, value] of Object.entries({
    email,
    name: 'Example',
    password: randomUUID(),
    invite_code: invite,
  })) {
    await page.locator('[name=' + name + ']').fill(value)
  }
  await click('Create account')
  await click('Enter manually')
  await click('Find programs')
  const nav = page.locator('nav')
  await nav.getByRole('button', { name: 'Inbox', exact: true }).click()
  await expect(page.getByLabel('Choose .eml files')).toBeEnabled()
  await page.getByLabel('Choose .eml files').setInputFiles({
    name: 'test.eml',
    mimeType: 'message/rfc822',
    buffer: Buffer.from(
      [
        'From: admissions@example.edu',
        'Subject: =?UTF-8?B?' + Buffer.from('工作台').toString('base64') + '?=',
        'Date: Wed, 02 Jun 2027 23:20:00 +0000',
        'Content-Type: text/plain; charset=utf-8',
        '',
        '我的申请',
        '',
      ].join('\r\n'),
    ),
  })
  await expect(page.locator('.mail-list-item strong')).toHaveText('工作台')
  await expect(page.locator('.mail-list-item .mail-end small')).toHaveText('06/03/2027')
  await expect(page.getByLabel('Task name')).toHaveValue('Review email · 工作台')
  await page.getByLabel('Task name').fill('我的申请')
  await language.selectOption('zh-CN')
  await expect(page.locator('.mail-list-item .mail-end small')).toHaveText('2027/06/03')
  await expect(page.getByLabel('任务名称')).toHaveValue('我的申请')
  await expect(page.locator('.mail-list-item strong')).toHaveText('工作台')
  await language.selectOption('en')
  await nav.getByRole('button', { name: 'Writing workspace', exact: true }).click()
  await click('New Essay')
  await page.getByLabel('Essay title').fill('工作台')
  await page.getByLabel('Essay body').fill('我的申请')
  await language.selectOption('zh-CN')
  await expect(page.getByLabel('文书标题')).toHaveValue('工作台')
  await expect(page.getByLabel('文书正文')).toHaveValue('我的申请')
  await click('保存版本')
  await expect(page.getByText(/已保存 · v1/).first()).toBeVisible()
  await click('设置')
  const other = await page.context().newPage()
  await other.goto('/')
  await expect(other.locator('nav')).toBeVisible()
  await page.locator('.language-settings select').selectOption('en')
  await expect(other.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByText('Display language', { exact: true })).toBeVisible()
  await other.close()
  await page.locator('.language-settings select').selectOption('auto')
  await expect(html).toHaveAttribute('lang', 'zh-CN')
  await page.reload()
  await expect(page.locator('.language-settings select')).toHaveValue('auto')
})

test('Unsupported system languages use English even when storage is unavailable', async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({ locale: 'fr-FR', viewport: { width: 375, height: 812 } })
  try {
    await page.addInitScript(() =>
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('Storage disabled', 'SecurityError')
        },
      }),
    )
    await page.goto(new URL('/', baseURL).href)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await page.getByRole('combobox', { name: 'Language' }).selectOption('zh-CN')
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)).toBe(true)
  } finally {
    await page.close()
  }
})
