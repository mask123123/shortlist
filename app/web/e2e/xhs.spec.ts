import { test, expect, Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { navigate } from './navigation'

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true })
}

async function openFeed(page: Page, baseURL?: string, en = false) {
  const invite = process.env.INVITE_CODE
  if (!invite || !baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname))
    throw Error('Use a local isolated test server with INVITE_CODE')
  await page.goto('/')
  if (en) await page.locator('.language-picker select').first().selectOption('en')
  await button(page, en ? 'Have an invite? Create an account' : '有邀请码？创建账号').click()
  for (const [name, value] of Object.entries({
    name: 'Example',
    email: 'xhs-' + randomUUID() + '@example.com',
    password: randomUUID(),
    invite_code: invite,
  }))
    await page.locator('[name=' + name + ']').fill(value)
  await button(page, en ? 'Create account' : '创建账号').click()
  await button(page, en ? 'Enter manually' : '直接填写档案').click()
  await button(page, en ? 'Find programs' : '确认并开始选校').click()
  await navigate(page, en ? 'Admissions feed' : '录取动态')
  await page.getByLabel(en ? 'Community intake year' : '社区入学年').selectOption('2027')
}

test('小红书分享文字在本机识别，明确核对并私存，重复或错误链接不写入', async ({ page, baseURL }) => {
  await openFeed(page, baseURL)
  const writes: string[] = []
  const external: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST') writes.push(r.postData() || '')
    if (/xiaohongshu|xhslink/.test(new URL(r.url()).hostname)) external.push(r.url())
  })
  const dialog = page.getByRole('dialog')
  const sample = [
    'private-synthetic-body 港科大 商业分析 2024年3月 收到offer http://xhslink.com/a/Sample?tracking=omit',
    'HKUST MSBA 2024/03 admitted https://xhslink.com/a/Sample#fragment',
    'NUS MSBA 2024-02 未录取 https://xiaohongshu.com/discovery/item/Two?token=omit',
    'HKUST interview and offer https://www.xiaohongshu.com/explore/Three',
    'HKU 2026fall 2024-01 applied https://www.xiaohongshu.com/explore/WrongYear',
    'https://www.xiaohongshu.com.not-a-site.example/explore/Spoof',
  ].join('\n\n')
  await button(page, '导入小红书').click()
  await dialog.getByLabel('粘贴分享文字').fill(sample)
  await button(page, '识别并核对').click()
  const rows = dialog.locator('fieldset')
  await expect(rows).toHaveCount(4)
  await rows.first().getByText('查看本机文字摘录').click()
  await expect(rows.first()).toContainText('private-synthetic-body')
  await rows.first().getByText('查看本机文字摘录').click()
  await expect(dialog.getByRole('status')).toContainText('已跳过无效条目 1 · 入学年不符 1')
  await expect(rows.nth(0).getByLabel('学校与项目')).toHaveValue('hkust-msba')
  await expect(rows.nth(0).getByLabel('发生月份')).toHaveValue('2024-03')
  await expect(rows.nth(0).getByLabel('进度类型')).toHaveValue('offer')
  await expect(rows.nth(1).getByRole('checkbox')).toBeDisabled()
  await expect(rows.nth(2).getByLabel('进度类型')).toHaveValue('rejected')
  await expect(rows.nth(3).getByLabel('进度类型')).toHaveValue('')
  await expect(button(page, '私存所选 · 0')).toBeDisabled()
  await expect(rows.nth(3).getByRole('checkbox')).toBeDisabled()
  await rows.nth(3).getByLabel('学校与项目').selectOption('hku-msc-ba')
  await rows.nth(3).getByLabel('发生月份').fill('2024-03')
  await rows.nth(3).getByLabel('进度类型').selectOption('interview')
  await dialog.getByLabel('全选可保存项').check()
  await rows.nth(3).getByRole('checkbox').uncheck()
  await page.screenshot({ path: 'test-results/review/xhs-desktop.png', animations: 'disabled' })
  expect(writes.filter((w) => w.includes('private-synthetic') || w.includes('xhslink'))).toEqual([])
  const saved = page.waitForRequest(
    (r) => r.url().endsWith('/community/xhs/import') && r.method() === 'POST',
  )
  await button(page, '私存所选 · 2').click()
  expect((await saved).postDataJSON()).toEqual({
    notes: [
      {
        slug: 'hkust-msba',
        kind: 'offer',
        month: '2024-03',
        intake: 2027,
        url: 'https://xhslink.com/a/Sample',
      },
      {
        slug: 'nus-msba',
        kind: 'rejected',
        month: '2024-02',
        intake: 2027,
        url: 'https://www.xiaohongshu.com/explore/Two',
      },
    ],
  })
  await expect(dialog).toHaveCount(0)
  await button(page, '只看小红书').click()
  await expect(page.getByText('https://xhslink.com/a/Sample', { exact: true })).toBeVisible()
  await expect(page.getByText('https://www.xiaohongshu.com/explore/Two', { exact: true })).toBeVisible()
  await button(page, '导入小红书').click()
  await dialog.getByLabel('粘贴分享文字').fill(sample)
  await button(page, '识别并核对').click()
  await expect(rows.first().getByRole('checkbox')).toBeDisabled()
  await expect(button(page, '私存所选 · 0')).toBeDisabled()
  await page.keyboard.press('Escape')
  expect(writes.join('')).not.toMatch(/private-synthetic|tracking|fragment|token=omit/)
  expect(external).toEqual([])
})

test('English mobile review supports local JSON, source preview and cancellation', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openFeed(page, baseURL, true)
  const note = {
    slug: 'hkust-msba',
    kind: 'interview',
    month: '2024-03',
    intake: 2027,
    url: 'https://www.xiaohongshu.com/explore/Synthetic',
  }
  await page.route('**/community/xhs/source?*', (route) =>
    route.fulfill({ json: { configured: true, notes: [note] } }),
  )
  await button(page, 'Import Xiaohongshu').click()
  const dialog = page.getByRole('dialog')
  await button(page, 'Review authorized feed · 1').click()
  await expect(dialog.getByLabel('University and program')).toHaveValue('hkust-msba')
  await button(page, 'Back to import').click()
  const files = dialog.locator('input[type=file]')
  await files.setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{oops'),
  })
  await expect(dialog.getByRole('alert')).toContainText('Invalid JSON')
  await files.setInputFiles({
    name: 'approved.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify([{ ...note, author: 'sensitive', text: 'synthetic' }])),
  })
  await expect(dialog.getByLabel('Milestone')).toHaveValue('interview')
  await expect(dialog.getByLabel('Month')).toHaveValue('2024-03')
  await expect(dialog).not.toContainText('sensitive')
  await expect(dialog.locator('.xhs-selected')).toContainText('MSc in Business Analytics')
  await dialog.getByLabel('Select 1').check()
  await expect(button(page, 'Save privately · 1')).toBeEnabled()
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.screenshot({ path: 'test-results/review/xhs-mobile.png', animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText(note.url, { exact: true })).toHaveCount(0)
})
