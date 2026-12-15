import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test.use({ screenshot: 'off', video: 'off', trace: 'off' })

function eml(subject: string, date?: string) {
  return {
    name: randomUUID() + '.eml',
    mimeType: 'message/rfc822',
    buffer: Buffer.from(
      [
        'Subject: ' + subject,
        'From: School <admissions@example.edu>',
        'To: Student <student@example.com>',
        ...(date ? ['Date: ' + date] : []),
        'Message-ID: <' + randomUUID() + '@example.edu>',
        'Content-Type: text/plain; charset=UTF-8',
        '',
        'Please review this notice.',
        '',
      ].join('\r\n'),
    ),
  }
}

test('收件箱按邮件时间倒序，搜索、筛选和刷新后仍将无日期邮件放在最后', async ({ page: p, baseURL }) => {
  const invite = process.env.INVITE_CODE
  const origin = new URL(baseURL || 'about:blank')
  if (!invite || !['localhost', '127.0.0.1'].includes(origin.hostname))
    throw Error('Use an isolated local server with INVITE_CODE')
  const click = (name: string) => p.getByRole('button', { name, exact: true }).click()
  const subjects = p.locator('.mail-list-item .mail-list-text strong')
  const expected = ['Update A', 'Update B', 'Bulletin', 'Update C', 'Update undated']

  await test.step('用隔离服务的新账号打开收件箱', async () => {
    await p.goto('/')
    expect(new URL(p.url()).origin).toBe(origin.origin)
    await click('有邀请码？创建账号')
    await p.locator('[name="name"]').fill('Ava Example')
    await p.locator('[name="email"]').fill('inbox-' + randomUUID() + '@example.com')
    await p.locator('[name="password"]').fill('local-' + randomUUID())
    await p.locator('[name="invite_code"]').fill(invite)
    await click('创建账号')
    await click('直接填写档案')
    await click('确认并开始选校')
    await p
      .locator('nav')
      .getByRole('button', { name: /^收件箱/ })
      .click()
  })

  await test.step('先导入最新一封，再乱序导入同日不同时区、往日和无日期的邮件', async () => {
    const input = p.getByLabel('选择 .eml 邮件')
    await expect(input).toBeEnabled()
    await input.setInputFiles(eml('Update A', 'Tue, 18 May 2027 03:00:00 +0000'))
    await expect(subjects).toHaveText(['Update A'])
    await input.setInputFiles([
      eml('Update C', 'Sun, 16 May 2027 16:00:00 +0800'),
      eml('Update B', 'Tue, 18 May 2027 09:00:00 +0800'),
      eml('Bulletin', 'Mon, 17 May 2027 12:00:00 +0800'),
      eml('Update undated'),
    ])
    await expect(subjects).toHaveText(expected)
  })

  await test.step('核对其中一封，再组合搜索和状态筛选', async () => {
    await p.locator('.mail-list-item').filter({ hasText: 'Update B' }).click()
    await click('标为已核对')
    await expect(p.getByRole('button', { name: '恢复待核对' })).toBeVisible()
    await expect(subjects).toHaveText(expected)
    await p.getByLabel('搜索邮件').fill('Update')
    await expect(subjects).toHaveText(['Update A', 'Update B', 'Update C', 'Update undated'])
    await click('待核对')
    await expect(subjects).toHaveText(['Update A', 'Update C', 'Update undated'])
  })

  await test.step('刷新后重新读取完整列表，默认选中最新邮件', async () => {
    await p.reload()
    await expect(subjects).toHaveText(expected)
    await expect(p.locator('.mail-list-item[aria-pressed="true"] .mail-list-text strong')).toHaveText(
      'Update A',
    )
  })
})
