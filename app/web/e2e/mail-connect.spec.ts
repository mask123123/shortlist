import { expect, test, type Page } from '@playwright/test'

test.use({ screenshot: 'off', video: 'off', trace: 'off', serviceWorkers: 'block' })

const code = 'synthetic-authorization-123'
const first = {
  id: 'header-a',
  subject: '面试安排',
  sender: 'Admissions <mba@hku.hk>',
  date: '2026-12-12T12:21:00+00:00',
}
const second = {
  id: 'header-b',
  subject: 'Application receipt',
  sender: 'admissions@comp.nus.edu.sg',
  date: '2026-12-13T03:04:00+00:00',
}

async function mock(page: Page, baseURL: string | undefined, desktop = true) {
  const local = new URL(baseURL || 'about:blank')
  if (!['127.0.0.1', 'localhost'].includes(local.hostname))
    throw new Error('An isolated local UI is required')
  const state = {
    available: true,
    connected: false,
    can_remember: true,
    remembered: false,
    email: null as string | null,
  }
  const box = {
    state,
    messages: [first, second],
    requests: [] as string[],
    imports: [] as string[][],
    errors: {} as Record<string, number>,
    partial: false,
    email: 'student@163.com',
    remember: false,
    violations: [] as string[],
  }
  const letters: object[] = []
  if (desktop)
    await page.addInitScript(() => {
      Object.defineProperty(window, 'shortlist', { value: { showLocalInvite: async () => {} } })
    })
  await page.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== local.origin) return route.abort()
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const path = url.pathname.slice('/api/v1'.length)
    const key = req.method() + ' ' + path
    box.requests.push(key)
    if (url.search || (key !== 'POST /mailbox/connect' && req.postData()?.includes(code)))
      box.violations.push('unexpected credentials')
    if (path.startsWith('/mailbox') && req.headers()['x-shortlist-user'] !== '118')
      box.violations.push('missing account header')
    const ok = (json: unknown) => route.fulfill({ json })
    if (key === 'POST /mailbox/connect') {
      const body = req.postDataJSON()
      if (
        body.email !== box.email ||
        body.authorization_code !== code ||
        body.remember !== box.remember ||
        Object.keys(body).sort().join(',') !== 'authorization_code,email,remember'
      )
        box.violations.push('unexpected connection request')
    }
    if (box.errors[key]) return route.fulfill({ status: box.errors[key], json: { detail: code } })
    switch (key) {
      case 'GET /auth/me':
        return ok({ id: 118, name: '示例用户', email: 'test@example.com' })
      case 'GET /profile':
        return ok({ onboarded: true })
      case 'GET /applications':
      case 'GET /tasks':
      case 'GET /documents':
      case 'GET /programs':
      case 'GET /program-flags':
        return ok([])
      case 'GET /inbox':
        return ok(letters)
      case 'GET /mailbox':
        return ok(state)
      case 'POST /mailbox/connect':
        return ok(Object.assign(state, { connected: true, email: box.email, remembered: box.remember }))
      case 'POST /mailbox/preview':
        if (!state.connected || req.postData() !== '{}') box.violations.push('invalid preview')
        return ok({ days: 90, limit: 30, messages: box.messages })
      case 'POST /mailbox/import': {
        if (!state.connected || Object.keys(req.postDataJSON()).join(',') !== 'ids')
          box.violations.push('invalid import')
        const ids: string[] = req.postDataJSON().ids
        box.imports.push(ids)
        letters.push({
          ...first,
          id: 1,
          summary: '示例摘要',
          received_at: first.date,
          status: 'new',
          category: 'interview',
          application_id: null,
          task_title: '参加面试',
          task_id: null,
          due_date: null,
          duplicate: false,
        })
        return ok({ imported: 1, duplicates: 0, failed: box.partial ? 1 : 0 })
      }
      case 'DELETE /mailbox':
        return ok(Object.assign(state, { email: null, connected: false, remembered: false }))
      default:
        box.violations.push(key)
        return route.abort()
    }
  })
  return box
}

async function fill(page: Page, address: string) {
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('邮箱地址').fill(address)
  const secret = dialog.getByLabel('客户端授权码', { exact: true })
  await expect(secret).toHaveAttribute('type', 'password')
  await expect(secret).toHaveAttribute('autocomplete', 'off')
  await secret.fill(code)
}

test('独立版只提交明确勾选的邮件，刷新列表，断开后保留摘要', async ({ page, baseURL }) => {
  const box = await mock(page, baseURL)
  await page.goto('/#mail')
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: '配置邮箱' }).click()
  await fill(page, box.email)
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await dialog.getByRole('button', { name: '连接邮箱' }).click()
  await expect(dialog).toContainText('仅本次登录')
  expect(box.requests).not.toContain('POST /mailbox/preview')
  await dialog.getByRole('button', { name: '预览来信' }).click()
  await expect(dialog.getByRole('button', { name: /同步所选/ })).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /面试安排/ }).check()
  expect(box.imports).toEqual([])
  const reads = box.requests.filter((r) => r === 'GET /inbox').length
  await dialog.getByRole('button', { name: '同步所选（1）' }).click()
  await expect(page.getByText('新增 1 封，重复 0 封，未导入 0 封。')).toBeVisible()
  await expect(page.locator('.mail-list-item')).toContainText('面试安排')
  expect(box.imports).toEqual([[first.id]])
  expect(box.requests.filter((r) => r === 'GET /inbox').length).toBeGreaterThan(reads)
  await page.getByRole('button', { name: '管理邮箱' }).click()
  await dialog.getByRole('button', { name: '断开邮箱' }).click()
  await expect(page.getByRole('button', { name: '配置邮箱' })).toBeVisible()
  await expect(page.locator('.mail-list-item')).toContainText('面试安排')
  expect(box.requests).toContain('DELETE /mailbox')
  expect(box.violations).toEqual([])
  expect(
    await page.evaluate(async () =>
      JSON.stringify([localStorage, sessionStorage, await indexedDB.databases()]),
    ),
  ).not.toContain(code)
})

test('手机尺寸校验 QQ 邮箱、清空授权码、处理过期预览与部分同步失败', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 720 })
  const box = await mock(page, baseURL)
  box.email = '12345@qq.com'
  box.state.can_remember = false
  box.errors['POST /mailbox/connect'] = 422
  await page.goto('/#mail')
  const dialog = page.getByRole('dialog')
  const submit = dialog.getByRole('button', { name: '连接邮箱' })
  await page.getByRole('button', { name: '配置邮箱' }).click()
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await fill(page, 'student@example.com')
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('填写完整')
  expect(box.requests).not.toContain('POST /mailbox/connect')
  await fill(page, box.email)
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('验证失败')
  await expect(dialog.getByLabel('客户端授权码', { exact: true })).toHaveValue('')
  await expect(page.locator('body')).not.toContainText(code)
  delete box.errors['POST /mailbox/connect']
  await fill(page, box.email)
  await submit.click()
  await dialog.getByRole('button', { name: '预览来信' }).click()
  await dialog.getByRole('checkbox', { name: '全选' }).check()
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  box.errors['POST /mailbox/import'] = 409
  await dialog.getByRole('button', { name: '同步所选（2）' }).click()
  await expect(dialog.getByRole('alert')).toContainText('过期')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  delete box.errors['POST /mailbox/import']
  box.partial = true
  await dialog.getByRole('button', { name: '预览来信' }).click()
  await dialog.getByRole('checkbox', { name: '全选' }).check()
  await dialog.getByRole('button', { name: '同步所选（2）' }).click()
  await expect(dialog.getByRole('alert')).toContainText('未导入 1 封')
  await dialog.getByRole('button', { name: '关闭' }).click()
  await expect(page.locator('.mail-list-item')).toContainText('面试安排')
  expect(box.violations).toEqual([])
})

test('仅支持钥匙串时可主动记住，空列表与断开失败可重试', async ({ page, baseURL }) => {
  const box = await mock(page, baseURL)
  box.remember = true
  box.messages = []
  await page.goto('/#mail')
  await page.getByRole('button', { name: '配置邮箱' }).click()
  const dialog = page.getByRole('dialog')
  await fill(page, box.email)
  await dialog.getByRole('checkbox', { name: /钥匙串/ }).check()
  await dialog.getByRole('button', { name: '连接邮箱' }).click()
  await expect(dialog).toContainText('已存入本机钥匙串')
  await dialog.getByRole('button', { name: '预览来信' }).click()
  await expect(dialog).toContainText('暂无符合条件')
  await expect(dialog.getByRole('button', { name: /同步所选/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '管理邮箱' }).click()
  box.errors['DELETE /mailbox'] = 502
  await dialog.getByRole('button', { name: '断开邮箱' }).click()
  await expect(dialog.getByRole('alert')).toContainText('未能确认')
  await expect(dialog).not.toContainText(code)
  delete box.errors['DELETE /mailbox']
  await dialog.getByRole('button', { name: '断开邮箱' }).click()
  await expect(page.getByRole('button', { name: '配置邮箱' })).toBeVisible()
  expect(box.violations).toEqual([])
})

test('普通浏览器保留手动导入且不请求邮箱接口', async ({ page, baseURL }) => {
  const box = await mock(page, baseURL, false)
  await page.goto('/#mail')
  await expect(page.getByRole('button', { name: '导入邮件' })).toBeEnabled()
  await expect(page.getByRole('button', { name: '配置邮箱' })).toHaveCount(0)
  await expect(page.locator('input[type=file][accept*=".eml"]')).toHaveCount(1)
  expect(box.requests.filter((r) => r.includes('mailbox'))).toEqual([])
  expect(box.violations).toEqual([])
})
