import { createHash } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'

test.use({ screenshot: 'off', video: 'off', trace: 'off', serviceWorkers: 'block' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const banner = (page: Page) => page.getByRole('region', { name: '材料库自动补全' })
const field = (page: Page, name: string) => page.locator('#ob-' + name)
const form = '背景调查表.txt'
const ielts = '雅思考试日期：2025-01-18\n雅思总分：6.5\n听力 7 阅读 7 写作 6 口语 6'
const body =
  '姓名：Another Name\n当前专业：Data Science\n学校：Test University\n' + ielts + '\nEXTRA_LINE'
const file = (id: number, type: string, filename: string, text: string, version = 1) => ({
  id,
  type,
  filename,
  text,
  version,
  group_id: filename,
  name: filename,
  created_at: '2026-01-01T00:00:00Z',
  size: Buffer.byteLength(text),
  sha256: createHash('sha256').update(text).digest('hex'),
})

async function open(
  page: Page,
  baseURL: string | undefined,
  files: ReturnType<typeof file>[],
  initial: Record<string, unknown> = {},
  delay?: Promise<void>,
) {
  const origin = new URL(baseURL || 'about:blank')
  if (!['127.0.0.1', 'localhost'].includes(origin.hostname)) throw Error('Use an isolated loopback UI')
  const user = { id: 21, name: 'Sample', email: 'user@example.invalid' }
  const profile = {
    name: user.name,
    email: user.email,
    onboarded: true,
    intake: '2027 Fall',
    ...initial,
  }
  const data = { read: [] as number[], saves: [] as Record<string, unknown>[], issues: [] as string[] }
  await page.addInitScript(() =>
    Object.defineProperty(window, 'shortlist', { value: { showLocalInvite: async () => {} } }),
  )
  page.on('pageerror', () => data.issues.push('unexpected page error'))
  await page.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin.origin) {
      data.issues.push('unexpected external request')
      return route.abort()
    }
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const path = url.pathname.slice('/api/v1'.length)
    const ok = (json: unknown) => route.fulfill({ json })
    if (req.method() === 'POST' && path === '/auth/login') {
      Object.assign(user, { id: 22, name: 'Second', email: 'two@example.invalid' })
      Object.assign(profile, user)
      return ok(user)
    }
    if (req.method() === 'GET') {
      if (path === '/auth/me') return ok(user)
      if (path === '/profile') return ok(profile)
      if (path === '/documents') return ok(user.id === 21 ? files.map(({ text, ...meta }) => meta) : [])
      if (path === '/coaching')
        return ok({ skills: [], providers: [], balance: 0, ledger: [], logs: [] })
      if (
        ['/essays', '/applications', '/tasks', '/programs', '/program-flags', '/calendar'].includes(path)
      )
        return ok([])
      const doc = files.find((f) => path === '/documents/' + f.id + '/original')
      if (doc) {
        if (req.headers()['x-shortlist-user'] !== String(user.id) || url.search)
          data.issues.push('missing user or unexpected query')
        data.read.push(doc.id)
        await delay
        return route.fulfill({ body: Buffer.from(doc.text), contentType: 'application/octet-stream' })
      }
    }
    if (req.method() === 'PUT' && path === '/profile') {
      const update = req.postDataJSON()
      data.saves.push(update)
      return ok(Object.assign(profile, update))
    }
    data.issues.push(req.method() + ' ' + path)
    return route.abort()
  })
  await page.goto('/#skills')
  if (!profile.onboarded) {
    await button(page, '下一步').click()
    return data
  }
  await page
    .locator((page.viewportSize()?.width || 0) < 600 ? '.mobilebar' : 'nav')
    .getByRole('button', { name: '个人档案', exact: true })
    .click()
  await expect(banner(page)).toBeVisible()
  return data
}

test('只从最新的相关原件补空值，不重新上传或拼接旧雅思成绩', async ({ page, baseURL }) => {
  const evidence = { file: '成绩核实.txt', excerpt: '雅思总分 7' }
  const data = await open(
    page,
    baseURL,
    [
      file(1, '申请表格', form, '当前专业：Old'),
      file(2, '申请表格', form, body, 2),
      file(3, 'CV', '简历.txt', '实习经历：Demo Intern'),
      file(4, '成绩与证书', '成绩单.txt', 'GPA: 3.7/4'),
      file(5, '成绩与证书', '重复成绩单.txt', 'GPA: 3.7/4'),
      file(6, '申请表格', '推荐信.txt', '学校：Other'),
      file(7, '申请表格', '护照.txt', '姓名：Other'),
      file(8, '申请表格', '密码.txt', '实习经历：Other'),
      file(9, 'Offer', 'Offer.txt', '实际录取通知'),
      file(10, 'PS', '个人陈述.txt', '学校：Other'),
    ],
    { ielts: 7, ielts_date: '2026-03-20', sources: { ielts: evidence } },
  )
  await expect(field(page, 'major')).toHaveValue('Data Science')
  await expect(field(page, 'name')).toHaveValue('Sample')
  await expect(field(page, 'gpa')).toHaveValue('3.7')
  await expect(field(page, 'internships')).toHaveValue('Demo Intern')
  await expect(field(page, 'ielts')).toHaveValue('7')
  await expect(field(page, 'ielts_min')).toHaveValue('')
  await banner(page).getByText('查看补充项与来源').click()
  await expect(banner(page).getByRole('list')).toContainText(form)
  expect(data.read).toEqual([2, 5, 3])
  expect(data.saves).toHaveLength(0)
  await button(page, '保存档案').click()
  await expect(page.getByText('档案已更新')).toBeVisible()
  expect(data.saves).toHaveLength(1)
  expect(data.saves[0]).toMatchObject({
    major: 'Data Science',
    ielts: 7,
    ielts_min: null,
    sources: { ielts: evidence, major: { file: form } },
  })
  expect(JSON.stringify(data.saves)).not.toContain('EXTRA_LINE')
  expect(data.issues).toEqual([])
})

test('手机上手动输入和清空优先，可忽略、再识别、重新选文件夹', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const data = await open(page, baseURL, [file(1, '申请表格', form, body)], {}, gate)
  await expect(button(page, '保存档案')).toBeDisabled()
  await field(page, 'major').fill('Manual')
  release()
  await expect(field(page, 'university')).toHaveValue('Test University')
  await expect(field(page, 'major')).toHaveValue('Manual')
  await field(page, 'university').clear()
  await button(page, '忽略本次建议').click()
  await expect(field(page, 'ielts')).toHaveValue('')
  await button(page, '重新识别材料库').click()
  await expect(field(page, 'ielts')).toHaveValue('6.5')
  await expect(field(page, 'major')).toHaveValue('Manual')
  await expect(field(page, 'university')).toHaveValue('')
  expect(await banner(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await button(page, '重新选择文件夹').click()
  await expect(page.getByLabel('选择申请材料文件夹')).toBeAttached()
  expect(data.read).toEqual([1, 1])
  expect(data.saves).toEqual([])
  expect(data.issues).toEqual([])
})

test('中止后忽略晚到的原件，校验不通过的文件也不参与补全', async ({ page, baseURL }) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const data = await open(
    page,
    baseURL,
    [
      file(2, '申请表格', form, body),
      { ...file(1, '成绩与证书', '成绩单.txt', 'GPA: 4/4'), text: 'GPA: 2/4' },
    ],
    {},
    gate,
  )
  await expect.poll(() => data.read.length).toBe(1)
  await button(page, '停止识别').click()
  const response = page.waitForResponse('**/documents/2/original')
  release()
  await response
  await expect(button(page, '保存档案')).toBeEnabled()
  await expect(field(page, 'major')).toHaveValue('')
  expect(data.read).toEqual([2])
  await button(page, '重新识别材料库').click()
  await expect(field(page, 'major')).toHaveValue('Data Science')
  await expect(field(page, 'gpa')).toHaveValue('')
  await expect(banner(page)).toContainText('1 份原件无法读取')
  expect(data.read).toEqual([2, 2, 1])
  expect(data.saves).toEqual([])
  expect(data.issues).toEqual([])
})

test('同一份原件、同日同分时才能补入已有成绩的单项', async ({ page, baseURL }) => {
  const source = { file: form, excerpt: 'IELTS · 2025-01-18' }
  const data = await open(
    page,
    baseURL,
    [
      file(1, '申请表格', form, body),
      file(
        2,
        '语言与考试',
        '雅思第二次.txt',
        ielts.replace('2025-01-18', '2026-03-21').replace('听力 7 阅读 7', '听力 8 阅读 6'),
      ),
    ],
    { ielts: 6.5, ielts_date: '2025-01-18', sources: { ielts: source, ielts_date: source } },
  )
  await expect(field(page, 'ielts_listening')).toHaveValue('7')
  await expect(field(page, 'ielts_min')).toHaveValue('6')
  await expect(field(page, 'ielts_date')).toHaveValue('2025-01-18')
  await field(page, 'ielts_writing').fill('5.5')
  await expect(field(page, 'ielts_listening')).toHaveValue('7')
  await expect(field(page, 'ielts_speaking')).toHaveValue('6')
  await expect(field(page, 'ielts_reading')).toHaveValue('7')
  await expect(field(page, 'ielts_min')).toHaveValue('5.5')
  await field(page, 'ielts_date').fill('2026-01-01')
  await expect(field(page, 'ielts_listening')).toHaveValue('')
  await expect(field(page, 'ielts_min')).toHaveValue('')
  await expect(field(page, 'ielts')).toHaveValue('6.5')
  expect(data.saves).toEqual([])
  expect(data.issues).toEqual([])
})

test('空白档案仅使用一次考试，已确认的项再次打开时不重复询问', async ({ page, baseURL }) => {
  const data = await open(page, baseURL, [
    file(2, '申请表格', form, body),
    file(1, '语言与考试', '雅思第二次.txt', '雅思考试日期：2026-03-21\n雅思总分：7'),
    file(3, 'CV', '简历.txt', '当前专业：Statistics'),
  ])
  await expect(field(page, 'ielts')).toHaveValue('7')
  await expect(field(page, 'ielts_date')).toHaveValue('2026-03-21')
  await expect(field(page, 'ielts_listening')).toHaveValue('')
  await expect(field(page, 'ielts_min')).toHaveValue('')
  await page.getByRole('radio', { name: /Statistics/ }).check()
  await button(page, '保存档案').click()
  await expect(page.getByText('档案已更新')).toBeVisible()
  await page.locator('nav').getByRole('button', { name: '个人档案', exact: true }).click()
  await expect(button(page, '重新识别材料库')).toBeVisible()
  await expect(field(page, 'major')).toHaveValue('Statistics')
  await expect(field(page, 'ielts_min')).toHaveValue('')
  await expect(page.locator('.ob-conflicts')).toHaveCount(0)
  expect(data.saves).toHaveLength(1)
  expect(data.saves[0]).toMatchObject({
    sources: { major: { file: '简历.txt' }, ielts: { file: '雅思第二次.txt' } },
  })
  expect(data.issues).toEqual([])
})

const upload = (name: string, text: string) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(text),
})
test('初次导入两份材料时不合拼不同场次的单项', async ({ page, baseURL }) => {
  const data = await open(page, baseURL, [], { onboarded: false })
  await page
    .getByLabel('选择申请材料', { exact: true })
    .setInputFiles([
      upload(form, ielts),
      upload('雅思第二次.txt', '雅思考试日期：2026-03-21\n雅思总分：7\n听力 8'),
    ])
  await button(page, '识别 2 份文件').click()
  await expect(page.getByText('雅思成绩只采用「雅思第二次.txt」中的一场记录。')).toBeVisible()
  await button(page, '编辑档案').click()
  await expect(field(page, 'ielts')).toHaveValue('7')
  await expect(field(page, 'ielts_listening')).toHaveValue('8')
  await expect(field(page, 'ielts_reading')).toHaveValue('')
  await expect(field(page, 'ielts_min')).toHaveValue('')
  expect(data.saves).toEqual([])
  expect(data.issues).toEqual([])
})

test('重新选择的背景表也不能补入另一天同总分的单项', async ({ page, baseURL }) => {
  const source = { file: form, excerpt: 'IELTS · 2026-03-21' }
  const data = await open(page, baseURL, [], {
    ielts: 6.5,
    ielts_date: '2026-03-21',
    sources: { ielts: source, ielts_date: source },
  })
  await button(page, '重新选择文件夹').click()
  await page
    .getByLabel('选择申请材料', { exact: true })
    .setInputFiles(upload(form, ielts + '\n学校：Demo University'))
  await button(page, '识别 1 份文件').click()
  await expect(page.getByText(/同一场考试，已跳过/)).toBeVisible()
  await button(page, '编辑档案').click()
  await expect(field(page, 'ielts')).toHaveValue('6.5')
  await expect(field(page, 'ielts_date')).toHaveValue('2026-03-21')
  await expect(field(page, 'ielts_listening')).toHaveValue('')
  await expect(field(page, 'ielts_min')).toHaveValue('')
  await expect(field(page, 'university')).toHaveValue('Demo University')
  expect(data.saves).toEqual([])
  expect(data.issues).toEqual([])
})

test('切换账号后不带入旧会话仍在读取的材料', async ({ page, baseURL }) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const data = await open(page, baseURL, [file(1, '申请表格', form, body)], {}, gate)
  await expect.poll(() => data.read.length).toBe(1)
  await page.evaluate(() => window.dispatchEvent(new Event('expired')))
  await page.locator('[name="email"]').fill('two@example.invalid')
  await page.locator('[name="password"]').fill('synthetic-login')
  await button(page, '登录').click()
  await page.locator('nav').getByRole('button', { name: '个人档案', exact: true }).click()
  release()
  await expect(field(page, 'name')).toHaveValue('Second')
  await expect(field(page, 'major')).toHaveValue('')
  await expect(banner(page)).toContainText('从已有材料补充档案')
  await button(page, '保存档案').click()
  await expect(page.getByText('档案已更新')).toBeVisible()
  expect(data.read).toEqual([1])
  expect(data.saves).toHaveLength(1)
  expect(data.saves[0]).toMatchObject({ name: 'Second', major: null, sources: {} })
  expect(data.issues).toEqual([])
})
