import { test, expect, type Page } from '@playwright/test'

test.use({ screenshot: 'off', trace: 'off', video: 'off', serviceWorkers: 'block' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const user = { id: 12, name: 'Demo', email: 'demo@example.invalid' }
const project = {
  slug: 'sample-masters',
  name: 'MSc Example',
  field: 'Business Analytics',
  url: 'https://demo.hku.hk/degree',
  school: 'The University of Hong Kong',
  application_id: 88,
}
const other = {
  slug: 'other-masters',
  name: 'Master of Technology',
  field: 'Computer Science',
  url: 'https://demo.nus.edu.sg/course',
  school: 'National University of Singapore',
  application_id: null,
}
const record = {
  id: 88,
  status: 'preparing',
  slug: project.slug,
  submission_status: 'submitted',
  tasks: [],
  documents: [],
}
const report = (page: Page) => page.evaluate(() => (window as any).events)
async function setup(
  page: Page,
  baseURL: string | undefined,
  mode: 'Mac' | 'web' | 'old' | 'limited' = 'Mac',
) {
  const origin = new URL(baseURL || 'about:blank')
  if (!['localhost', '127.0.0.1'].includes(origin.hostname)) throw Error('Use a loopback origin')
  const failures: string[] = []
  const data = {
    profile: {
      onboarded: true,
      intake: '2027 Fall',
      name: user.name,
      email: user.email,
      major: 'Math',
      ielts: 7,
      work_months: 0,
      skills: 'omitted',
      notes: 'omitted',
      sources: { name: { file: 'private.pdf' } },
      gpa: null,
      gre: ' ',
      degree: 'x'.repeat(257),
      rank: [],
    },
    records: [{ ...record }],
    hold: undefined as Promise<void> | undefined,
  }
  page.on('pageerror', () => failures.push('Unexpected page error'))
  await page.addInitScript((mode) => {
    const events: unknown[] = []
    Object.defineProperty(window, 'events', { value: events })
    if (mode !== 'web')
      Object.defineProperty(window, 'shortlist', {
        value: {
          openPortal: async (url: string) => events.push(['read', url]),
          ...(mode === 'limited' ? { supportedPrograms: ['other-masters'] } : {}),
          ...(mode === 'Mac' || mode === 'limited'
            ? {
                startApplication: async (options: unknown) => events.push(['start', options]),
                closeApplication: async () => events.push(['close']),
              }
            : {}),
        },
      })
  }, mode)
  await page.route('**/*', async (route) => {
    const req = route.request(),
      u = new URL(req.url())
    if (u.origin !== origin.origin || req.method() !== 'GET') {
      failures.push('Unexpected navigation or write')
      return route.abort()
    }
    if (!u.pathname.startsWith('/api/')) return route.continue()
    const path = u.pathname.slice('/api/v1'.length)
    const send = (json: unknown) => route.fulfill({ json })
    if (path === '/auth/me') return send(user)
    if (path === '/profile') {
      await data.hold
      return send(data.profile)
    }
    if (path === '/essays') return send([{ id: 1, type: 'PS', title: 'Draft', content: 'Example PS' }])
    if (path === '/programs') return send([project, other])
    if (path === '/applications') return send(data.records)
    if (path === '/coaching')
      return send({ skills: [], providers: [], balance: 0, ledger: [], logs: [] })
    if (['/tasks', '/documents', '/program-flags'].includes(path)) return send([])
    failures.push('Unexpected API')
    return route.abort()
  })
  await page.goto('/#portal')
  await expect(page.getByRole('heading', { name: '网申浏览器' })).toBeVisible()
  return { failures, data }
}

test('Mac 只读浏览不带档案，跨校和付款链接被拒绝，已递交项目先核对', async ({ page, baseURL }) => {
  const { failures, data } = await setup(page, baseURL)
  await expect(page.getByRole('article')).toHaveCount(1)
  await button(page, '只读官网').click()
  await button(page, '辅助网申').click()
  const dlg = page.getByRole('dialog', { name: '辅助网申' })
  const entry = dlg.getByLabel('网申入口')
  const launch = button(page, '打开网申浏览器')
  await expect(launch).toBeDisabled()
  await dlg.getByRole('checkbox').check()
  await expect(launch).toBeEnabled()
  for (const url of [
    'http://admission.hku.hk/start',
    'https://hku.hk.example.invalid/',
    'https://hku.hk@demo.hku.hk/start',
    'https://demo.hku.hk:8080/',
    'https://demo.hku.hk/entry?access_token=placeholder',
    'https://apply.nus.edu.sg/',
    'https://demo.hku.hk/start?next=https%253A%252F%252Fother.example',
    'https://demo.hku.hk/%2570ayment',
    'https://demo.hku.hk/付款',
  ]) {
    await entry.fill(url)
    await expect(dlg.getByRole('alert')).toBeVisible()
    await dlg.getByRole('checkbox').check()
    await expect(launch).toBeDisabled()
  }
  const url = 'https://apply.hku.hk/graduate?year=2027'
  await entry.fill(url)
  await expect(dlg.getByRole('checkbox')).not.toBeChecked()
  expect(await report(page)).toEqual([['read', project.url]])
  data.profile.major = 'Economics'
  await dlg.getByRole('checkbox').check()
  await launch.click()
  await expect(dlg).not.toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('expired')))
  await expect(button(page, '登录')).toBeVisible()
  expect(await report(page)).toEqual([
    ['read', project.url],
    [
      'start',
      {
        url,
        officialUrl: project.url,
        slug: project.slug,
        title: project.name,
        userId: user.id,
        profile: { name: user.name, email: user.email, major: 'Economics', ielts: 7, work_months: 0 },
      },
    ],
    ['close'],
  ])
  expect(failures).toEqual([])
})

test('全部目录可按简称检索，使用官网入口，窄屏布局和会话取消均有效', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  const { failures, data } = await setup(page, baseURL)
  const search = page.getByLabel('查找入口')
  await search.fill('NUS')
  await expect(page.getByRole('article')).toHaveCount(0)
  await button(page, '全部项目 2').click()
  await expect(page.getByRole('article')).toHaveCount(1)
  await button(page, '辅助网申').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  expect(
    await page
      .locator('.center,dialog')
      .evaluateAll((nodes) => nodes.every((n) => n.clientWidth + 2 >= n.scrollWidth)),
  ).toBe(true)
  let release = () => {}
  data.hold = new Promise<void>((ok) => {
    release = ok
  })
  await button(page, '打开网申浏览器').click()
  await button(page, '取消').click()
  release()
  await button(page, '辅助网申').click()
  await button(page, '打开网申浏览器').click()
  await expect(dialog).not.toBeVisible()
  expect(await report(page)).toEqual([
    ['start', expect.objectContaining({ slug: other.slug, url: other.url, officialUrl: other.url })],
  ])
  expect(failures).toEqual([])
})

test('网申打开前复核最新递交状态，避免未确认的重复操作', async ({ page, baseURL }) => {
  const { failures, data } = await setup(page, baseURL)
  await button(page, '全部项目 2').click()
  await page.getByLabel('查找入口').fill('NUS')
  await button(page, '辅助网申').click()
  data.records.push({ ...record, id: 89, slug: other.slug })
  await button(page, '打开网申浏览器').click()
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByRole('alert')).toContainText('申请进度刚刚变化')
  await expect(button(page, '打开网申浏览器')).toBeDisabled()
  await expect(dlg.getByRole('checkbox')).not.toBeChecked()
  expect(await report(page)).toEqual([])
  expect(failures).toEqual([])
})

test('Web 与旧版客户端均保留各自的官网入口，不显示辅助网申', async ({ page, baseURL }) => {
  const { failures } = await setup(page, baseURL, 'web')
  await expect(page.getByRole('link', { name: '打开官网' })).toHaveAttribute('href', project.url)
  await expect(button(page, '辅助网申')).toHaveCount(0)
  expect(failures).toEqual([])
  const old = await page.context().newPage()
  const state = await setup(old, baseURL, 'old')
  await button(old, '只读官网').click()
  await expect(button(old, '辅助网申')).toHaveCount(0)
  expect(await report(old)).toEqual([['read', project.url]])
  expect(state.failures).toEqual([])
  await old.close()
})

test('Mac 未适配项目仅演示预填，核对文书时不启动真实学校窗口', async ({ page, baseURL }) => {
  const { failures } = await setup(page, baseURL, 'limited')
  await expect(button(page, '辅助网申')).toHaveCount(0)
  await expect(button(page, '只读官网')).toHaveCount(0)
  await button(page, '演示预填').click()
  await button(page, '核对表单').click()
  await expect(page.getByRole('dialog', { name: '演示核对' })).toBeVisible()
  await expect(page.locator('textarea[aria-label="PS / SOP"]')).toHaveValue('Example PS')
  expect(await report(page)).toEqual([])
  expect(failures).toEqual([])
})
