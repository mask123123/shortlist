import { test, expect, type Page } from '@playwright/test'

test.use({ screenshot: 'off', video: 'off', trace: 'off', serviceWorkers: 'block' })

async function setup(page: Page, baseURL: string | undefined, desktop = true) {
  const local = new URL(baseURL || 'about:blank')
  if (!['127.0.0.1', 'localhost'].includes(local.hostname)) throw new Error('Use an isolated local UI')
  const oldDay = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
  const source = {
    status: 'matched',
    checked_at: '2026-10-03T08:00:00+00:00',
    changed: [] as string[],
    total: 2,
    failed: 0,
  }
  const program = {
    slug: 'hkust-msba',
    school: 'The Hong Kong University of Science and Technology',
    name: 'MSc Business Analytics',
    field: 'Business Analytics',
    country: 'Hong Kong',
    url: 'https://example.invalid',
    verified_at: '2026-10-03',
    status: 'verified',
    deadlines: [],
    next_deadline: oldDay,
    warnings: [],
    evidence: [],
    courses: [],
    monitor: source,
    application_id: 1,
    favorite: true,
    match: { tier: '适合', score: 88, unknowns: [], risks: [], checks: [] },
  }
  const task = {
    id: 5,
    title: '复核面试轮次',
    application_id: 1,
    program_slug: program.slug,
    needs_review: true,
    review_reason: '原定时刻已变化。',
    done: false,
    original_due_date: oldDay,
    original_due_time: '12:00',
    due_date: null,
    due_time: null,
  }
  const application = {
    id: 1,
    slug: program.slug,
    status: 'preparing',
    deadline: null as string | null,
    original_deadline: oldDay,
    needs_review: true,
    documents: [],
    tasks: [task],
    notes: '',
    review_reason: '原日期已不在当前核实的申请轮次中。',
  }
  const state = {
    program,
    task,
    application,
    oldDay,
    reads: 0,
    checks: [] as string[],
    patches: [] as Record<string, unknown>[],
    outcome: 'cancelled',
    failedRefresh: false,
  }
  if (desktop) {
    await page.exposeFunction('fakeProgramCheck', (slug: string) => {
      state.checks.push(slug)
      if (state.outcome !== 'success') return { ok: false, reason: state.outcome }
      source.status = 'changed'
      source.changed = ['deadlines']
      source.checked_at = '2026-12-15T15:55:00+00:00'
      Object.assign(program, { status: 'changed', next_deadline: null })
      return { ok: true, slug, cached: true, ...source }
    })
    await page.addInitScript(() => {
      Object.defineProperty(window, 'shortlist', {
        value: { checkProgram: (window as any).fakeProgramCheck },
      })
    })
  }
  await page.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== local.origin) return route.abort()
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const key = req.method() + ' ' + url.pathname.slice(8)
    const ok = (json: unknown) => route.fulfill({ json })
    switch (key) {
      case 'GET auth/me':
        return ok({ id: 118, name: '示例用户', email: 'test@example.com' })
      case 'GET profile':
        return ok({ onboarded: true, ielts: 5.5 })
      case 'GET programs':
        state.reads++
        if (state.failedRefresh) return route.fulfill({ status: 503, json: { detail: 'offline' } })
        return ok([
          program,
          {
            ...program,
            application_id: null,
            slug: 'nus-msba',
            school: 'National University of Singapore',
            monitor: { ...source, status: 'needs_review', changed: [] },
          },
        ])
      case 'GET program-flags':
        return ok([program.slug])
      case 'GET applications':
        return ok([application])
      case 'GET tasks':
        return ok([task])
      case 'GET calendar':
        return ok(
          application.deadline
            ? [
                {
                  id: 1,
                  kind: 'application',
                  title: '旧日期',
                  date: application.deadline,
                  done: false,
                  application_id: 1,
                  needs_review: application.needs_review,
                },
              ]
            : [],
        )
      case 'POST matches':
        return ok([{ ...program, match: { ...program.match, score: 100 } }])
      case 'PATCH tasks/5':
      case 'PATCH applications/1': {
        const body = req.postDataJSON()
        state.patches.push(body)
        const row = key.includes('tasks') ? task : application
        if (body.confirm_deadline) row.needs_review = false
        return ok(Object.assign(row, body))
      }
      default:
        return req.method() === 'GET' ? ok([]) : route.abort()
    }
  })
  return state
}

test('桌面检查可以取消，成功后整库刷新并清空模拟成绩', async ({ page, baseURL }) => {
  const state = await setup(page, baseURL)
  await page.goto('/#explore')
  await page.getByRole('button', { name: '模拟成绩', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('[name=ielts]').fill('8')
  await dialog.getByRole('button', { name: '应用模拟成绩' }).click()
  await expect(page.locator('.simulation-summary')).toBeVisible()
  await page.getByRole('button', { name: '官网依据' }).click()
  const check = page.getByRole('button', { name: '检查本项目官网' })
  const reads = state.reads
  await check.click()
  await expect(page.getByText('已取消检查')).toBeVisible()
  expect(state.reads).toBe(reads)
  state.outcome = 'busy'
  await check.click()
  await expect(page.getByText(/正在检查其他项目/)).toBeVisible()
  await expect(page.locator('.simulation-summary')).toBeVisible()
  state.outcome = 'success'
  await check.click()
  await expect(page.locator('.snapshot')).toContainText('已复用近期检查')
  await expect(page.locator('.snapshot')).toContainText('待复核 · 申请轮次')
  await expect(page.locator('.simulation-summary')).toHaveCount(0)
  expect(state.reads).toBeGreaterThan(reads)
  expect(state.checks).toEqual(Array(3).fill(state.program.slug))
})

test('目录刷新失败后可以只刷新，官网监控支持待补充原文过滤', async ({ page, baseURL }) => {
  const state = await setup(page, baseURL)
  state.outcome = 'success'
  await page.goto('/#monitor')
  await expect(page.locator('.snapshot')).toBeVisible()
  state.failedRefresh = true
  await page.getByRole('button', { name: '检查本项目官网' }).click()
  await expect(page.locator('.snapshot')).toContainText('目录刷新失败')
  state.failedRefresh = false
  await page.getByRole('button', { name: '重新刷新目录' }).click()
  await expect(page.locator('.snapshot')).toContainText('目录已刷新')
  expect(state.checks).toEqual([state.program.slug])
  await page.locator('.monitor-stats').getByText('待补依据').click()
  await expect(page.locator('.program-main')).toHaveCount(1)
  await expect(page.locator('.program-main')).toContainText('新加坡国立大学')
})

test('日历待复核记录允许只修改备注和待办名，明确核对后提交日期', async ({ page, baseURL }) => {
  const state = await setup(page, baseURL, false)
  await page.goto('/#calendar')
  const reviews = page.locator('.review-queue')
  await expect(reviews).toContainText('日期待复核 · 2 项')
  await expect(reviews).toContainText('12:00')
  const editTask = reviews.locator('.task .grow')
  await editTask.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('[name=due_date]')).toHaveCount(0)
  await dialog.locator('[name=title]').fill('核实面试日期')
  await dialog.getByRole('button', { name: '保存待办' }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.patches[0]).toEqual({ title: '核实面试日期', application_id: 1 })
  await editTask.click()
  await dialog.getByRole('checkbox', { name: /我已核对/ }).check()
  await expect(dialog.locator('[name=due_time]')).toHaveValue('12:00')
  await dialog.locator('[name=due_date]').fill('')
  await dialog.getByRole('button', { name: '保存待办' }).click()
  expect(state.patches).toHaveLength(1)
  await dialog.locator('[name=due_date]').fill(state.oldDay)
  await dialog.getByRole('button', { name: '保存待办' }).click()
  await expect(reviews).toContainText('日期待复核 · 1 项')
  expect(state.patches[1]).toMatchObject({
    due_date: state.oldDay,
    due_time: '12:00',
    confirm_deadline: true,
  })
  await reviews.locator('.list-entry').click()
  const pane = page.locator('.pane')
  await expect(pane.getByLabel('跟进日期')).toBeDisabled()
  await pane.getByLabel('申请备注').fill('仅改备注')
  const save = pane.getByRole('button', { name: '保存申请记录' })
  await save.click()
  await expect(save).toBeEnabled()
  expect(state.patches[2]).toEqual({ notes: '仅改备注', status: 'preparing' })
  await pane.getByRole('checkbox', { name: /我已核对/ }).check()
  await pane.getByLabel('跟进日期').fill('2028-03-14')
  await save.click()
  await expect(pane.locator('.review-date')).toHaveCount(0)
  expect(state.patches[3]).toMatchObject({ deadline: '2028-03-14', confirm_deadline: true })
})

test('普通浏览器无检查按钮，来源未知的原日期在手机日历中仍保留', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 750 })
  const state = await setup(page, baseURL, false)
  state.application.deadline = state.oldDay
  state.application.review_reason = '旧记录未标明日期来源，请核对后确认。'
  await page.goto('/#calendar')
  await expect(page.getByText('原日期来源待复核')).toBeVisible()
  await expect(page.locator('.review-queue')).toContainText('未标明')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.goto('/#monitor')
  await page.locator('.program-main').first().click()
  await expect(page.locator('.snapshot')).toBeVisible()
  await expect(page.getByRole('button', { name: '检查本项目官网' })).toHaveCount(0)
})
