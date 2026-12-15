import { expect, test, type Page } from '@playwright/test'

test.use({ screenshot: 'off', video: 'off', trace: 'off', serviceWorkers: 'block' })
const button = (page: Page, title: string) => page.getByRole('button', { name: title, exact: true })
const slot = '预设密钥组',
  model = '预设模型'
const draft = 'A local sample draft, kept across switches.'
const key = 'synthetic-test-credential'
const endpoint = '/coaching/personal'
const presets = [
  { slot: 3, service: 'first.invalid', models: ['draft-one', 'draft-two'] },
  { slot: 7, service: 'other.invalid', models: ['second-a', 'second-b'] },
]
type Access = {
  configured: boolean
  can_remember: boolean
  active_slot: number | null
  service?: string
  model?: string
  configuration?: string
  remembered?: boolean
  slots: typeof presets | null
  services: Record<string, string>
}
async function mock(page: Page, baseURL?: string, slots: typeof presets | null = presets) {
  const origin = new URL(baseURL || 'about:blank')
  if (!['127.0.0.1', 'localhost'].includes(origin.hostname)) throw Error('Use an isolated loopback UI')
  const state: Access = {
    configured: false,
    can_remember: true,
    active_slot: null,
    slots,
    services: { Example: 'https://manual.invalid/v1' },
  }
  const data = {
    state,
    requests: [] as string[],
    selections: [] as unknown[],
    asked: [] as unknown[],
    issues: [] as string[],
    failNext: false,
  }
  const setup = (model: string, service: string, active_slot: number | null, remembered = true) =>
    Object.assign(state, {
      configured: true,
      remembered,
      model,
      service,
      active_slot,
      configuration: 'config-' + data.requests.length,
    })
  const clear = () =>
    Object.assign(state, {
      active_slot: null,
      configured: false,
      service: undefined,
      model: undefined,
      configuration: undefined,
    })
  await page.addInitScript(() =>
    Object.defineProperty(window, 'shortlist', { value: { showLocalInvite: async () => {} } }),
  )
  page.on('pageerror', () => data.issues.push('unexpected page error'))
  await page.route('**/*', async (r) => {
    const req = r.request(),
      url = new URL(req.url())
    if (url.origin !== origin.origin) {
      data.issues.push('unexpected external request')
      return r.abort()
    }
    if (!url.pathname.startsWith('/api/')) return r.continue()
    const path = url.pathname.slice('/api/v1'.length)
    const ok = (json: unknown) => r.fulfill({ json })
    const method = req.method()
    if (path.startsWith(endpoint)) {
      const op = method + ' ' + (path.slice(endpoint.length) || '/')
      data.requests.push(op)
      if (req.headers()['x-shortlist-user'] !== '21' || url.search)
        data.issues.push('missing user or unexpected query')
      if (
        (op !== 'PUT /' && req.postData()?.includes(key)) ||
        (op !== 'POST /ask' && req.postData()?.includes(draft))
      )
        data.issues.push('unexpected content')
      if (op === 'GET /') return ok(state)
      if (op === 'POST /select') {
        const body = req.postDataJSON()
        data.selections.push(body)
        if (data.failNext) {
          data.failNext = false
          return r.fulfill({ status: 409, json: { detail: key } })
        }
        const selected = slots?.find((s) => s.slot === body.slot && s.models.includes(body.model))
        if (selected && Object.keys(body).sort().join(',') === 'model,slot')
          return ok(setup(body.model, selected.service, selected.slot))
      }
      if (op === 'POST /ask') {
        data.asked.push(req.postDataJSON())
        return ok({ answer: 'Synthetic answer.', tokens: 5 })
      }
      if (op === 'POST /disconnect' && req.postData() === '{}') return ok(clear())
      if (op === 'PUT /') {
        const body = req.postDataJSON()
        if (
          body.service !== 'Example' ||
          body.api_key !== key ||
          !body.remember ||
          body.model !== 'personal-demo'
        )
          data.issues.push('unexpected manual configuration')
        return ok(setup(body.model, body.service, null, body.remember))
      }
      if (op === 'DELETE /') return ok(state.active_slot == null ? clear() : state)
      if (op === 'POST /unlock') return ok(setup('personal-demo', 'Example', null))
    }
    if (method === 'GET') {
      if (path === '/auth/me') return ok({ id: 21, name: 'Sample', email: 'user@example.invalid' })
      if (path === '/profile') return ok({ onboarded: true })
      if (path === '/coaching')
        return ok({ skills: [], providers: [], balance: 0, ledger: [], logs: [] })
      if (
        ['/essays', '/applications', '/documents', '/tasks', '/programs', '/program-flags'].includes(
          path,
        )
      )
        return ok([])
    }
    data.issues.push('unexpected endpoint')
    return r.abort()
  })
  return data
}

test('模型设置仅在确认后启用预设，断开与移除个人密钥分开处理', async ({ page, baseURL }) => {
  const data = await mock(page, baseURL)
  await page.goto('/#skills')
  await button(page, '模型设置').click()
  await page.getByLabel(slot).selectOption('7')
  await page.getByLabel(model).selectOption('second-b')
  await expect(page.getByText(/所选服务域名为 other.invalid/)).toBeVisible()
  expect(data.requests.every((op) => op === 'GET /')).toBe(true)
  await button(page, '启用所选模型').click()
  await expect(page.getByText('正在使用预设密钥组 7')).toBeVisible()
  expect(data.selections).toEqual([{ slot: 7, model: 'second-b' }])
  await expect(page.getByLabel('模型服务')).toHaveValue('Example')
  await button(page, '断开预设密钥组').click()
  await expect(page.getByText(/已从本次登录断开/)).toBeVisible()
  expect(data.requests.filter((op) => op !== 'GET /')).toEqual(['POST /select', 'POST /disconnect'])
  const input = page.locator('[name="key"]')
  await expect(input).toHaveAttribute('type', 'password')
  await page.getByLabel('模型 ID').fill('personal-demo')
  await input.fill(key)
  await page.getByLabel(/保存在本机钥匙串/).check()
  await button(page, '保存配置').click()
  await expect(page.locator('.personal-current')).toContainText('manual.invalid')
  await expect(input).toHaveValue('')
  await page.getByLabel(slot).selectOption('3')
  await button(page, '启用所选模型').click()
  await expect(page.getByText('正在使用预设密钥组 3')).toBeVisible()
  page.once('dialog', (dialog) => dialog.dismiss())
  await button(page, '移除个人密钥').click()
  expect(data.requests).not.toContain('DELETE /')
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, '移除个人密钥').click()
  await expect(page.getByText(/已移除手动填写/)).toBeVisible()
  await expect(page.getByText('正在使用预设密钥组 3')).toBeVisible()
  await expect(page.getByLabel(slot).locator('option')).toHaveCount(2)
  expect(data.requests.filter((op) => op !== 'GET /')).toEqual([
    'POST /select',
    'POST /disconnect',
    'PUT /',
    'POST /select',
    'DELETE /',
  ])
  expect(data.asked).toEqual([])
  expect(data.issues).toEqual([])
  expect(
    await page.evaluate(async () =>
      JSON.stringify([localStorage, sessionStorage, await indexedDB.databases()]),
    ),
  ).not.toContain(key)
})

test('询问模型切换密钥组或模型需再次同意，失败或断开保留正文', async ({ page, baseURL }) => {
  const data = await mock(page, baseURL)
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto('/#writer')
  await button(page, '新建文书').click()
  await page.getByLabel('文书正文').fill(draft)
  await button(page, '询问模型').click()
  const dialog = page.getByRole('dialog')
  const text = dialog.getByLabel('本次发送的内容')
  const consent = dialog.getByRole('checkbox')
  const send = button(page, '确认发送一次')
  const enable = button(page, '启用所选模型')
  await expect(text).toHaveValue(draft)
  expect(data.requests.every((op) => op === 'GET /')).toBe(true)
  await enable.click()
  await expect(consent).not.toBeChecked()
  await expect(send).toBeDisabled()
  await consent.check()
  const revised = draft + ' Revised.'
  await text.fill(revised)
  await expect(consent).not.toBeChecked()
  await consent.check()
  await page.getByLabel(model).selectOption('draft-two')
  await expect(consent).not.toBeChecked()
  await expect(consent).toBeDisabled()
  await expect(send).toBeDisabled()
  expect(data.selections).toHaveLength(1)
  data.failNext = true
  await enable.click()
  await expect(dialog.getByRole('alert')).toContainText('未能启用')
  await expect(dialog).not.toContainText(key)
  await expect(text).toHaveValue(revised)
  await expect(send).toBeDisabled()
  await enable.click()
  await expect(consent).toBeEnabled()
  await consent.check()
  await page.getByLabel(slot).selectOption('7')
  await expect(consent).not.toBeChecked()
  await expect(page.getByLabel(model)).toHaveValue('second-a')
  await enable.click()
  await expect(dialog.getByText(/发送给 other.invalid/)).toBeVisible()
  await expect(consent).not.toBeChecked()
  await expect(text).toHaveValue(revised)
  await expect(send).toBeDisabled()
  expect(data.asked).toEqual([])
  const configuration = data.state.configuration
  await consent.check()
  await send.click()
  await expect(dialog.getByText('Synthetic answer.')).toBeVisible()
  expect(data.asked).toEqual([{ purpose: 'writer', text: revised, configuration, consent: true }])
  await expect(consent).not.toBeChecked()
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 2)).toBe(true)
  await button(page, '断开预设密钥组').click()
  await expect(consent).toHaveCount(0)
  await expect(text).toHaveValue(revised)
  await expect(dialog.getByText('Synthetic answer.')).toHaveCount(0)
  expect(data.requests).not.toContain('DELETE /')
  expect(data.issues).toEqual([])
})
test('未导入预设时仍可手动解锁个人配置', async ({ page, baseURL }) => {
  const data = await mock(page, baseURL, null)
  await page.goto('/#skills')
  await button(page, '模型设置').click()
  await expect(button(page, '从钥匙串解锁')).toBeVisible()
  await expect(page.getByLabel(slot)).toHaveCount(0)
  expect(data.requests.every((op) => op === 'GET /')).toBe(true)
  await button(page, '从钥匙串解锁').click()
  await expect(page.locator('.personal-current')).toContainText('personal-demo')
  expect(data.requests.filter((op) => op !== 'GET /')).toEqual(['POST /unlock'])
  expect(data.issues).toEqual([])
})

test('预设域名变更时明确区分当前地址和待启用的地址', async ({ page, baseURL }) => {
  const data = await mock(page, baseURL)
  Object.assign(data.state, {
    configured: true,
    service: 'previous.invalid',
    active_slot: 3,
    model: 'draft-one',
    configuration: 'initial',
  })
  await page.goto('/#writer')
  await button(page, '新建文书').click()
  await button(page, '询问模型').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('.personal-current')).toContainText('previous.invalid')
  await expect(dialog.locator('.personal-presets')).toContainText('所选服务域名为 first.invalid')
  await expect(dialog.getByRole('checkbox')).toBeDisabled()
  await button(page, '启用所选模型').click()
  await expect(dialog.locator('.personal-current')).toContainText('first.invalid')
  await expect(dialog.getByRole('checkbox')).toBeEnabled()
  await dialog.getByRole('checkbox').check()
  await page.getByLabel(slot).selectOption('7')
  await button(page, '取消切换').click()
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await expect(page.getByLabel(slot)).toHaveValue('3')
  expect(data.selections).toEqual([{ slot: 3, model: 'draft-one' }])
  expect(data.asked).toEqual([])
  expect(data.issues).toEqual([])
})
