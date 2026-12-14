import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test.use({ screenshot: 'off', video: 'off', trace: 'off' })

test('选校项目的双语名称、字号层级、收藏、对比和窄屏排版', async ({ page, baseURL }) => {
  const invite = process.env.INVITE_CODE
  if (!invite || !baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname))
    throw Error('Local test server required')
  const name = 'Program test'
  expect(
    (
      await page.request.post('/api/v1/auth/register', {
        data: {
          name,
          email: randomUUID() + '@example.com',
          password: randomUUID(),
          invite_code: invite,
        },
      })
    ).ok(),
  ).toBe(true)
  expect(
    (
      await page.request.put('/api/v1/profile', { data: { name, onboarded: true, intake: '2027 Fall' } })
    ).ok(),
  ).toBe(true)
  await page.goto('/#explore')
  const zh = '商业分析理学硕士'
  const en = 'MSc in Business Analytics'
  const find = page.getByLabel('搜索院校或项目')
  const rows = page.locator('.program-main')
  const titles = rows.locator('.program-name strong')
  await expect(titles).toHaveCount(106)
  await expect(rows.locator('.program-original')).toHaveCount(106)
  await find.fill(zh)
  await expect(rows).toHaveCount(5)
  const hkust = rows.filter({ hasText: '香港科技大学' })
  await expect(hkust.locator('.program-name strong')).toHaveText(zh)
  await expect(hkust.locator('.program-original')).toHaveText(en)
  expect(
    await hkust.evaluate((el) => {
      const size = (q: string) => parseFloat(getComputedStyle(el.querySelector(q)!).fontSize)
      return (
        size('.program-name strong') > size('.program-original') &&
        size('.program-original') > size('.program-school')
      )
    }),
  ).toBe(true)
  await hkust.click()
  await expect(page.locator('.program-label .program-name strong')).toHaveText(zh)
  await page.getByRole('button', { name: '收藏项目', exact: true }).click()
  await expect(page.getByRole('button', { name: '已收藏', exact: true })).toBeVisible()
  const compare = page.locator('.end-actions input')
  await compare.nth(0).check()
  await compare.nth(1).check()
  await page.getByRole('button', { name: /对比项目/ }).click()
  await expect(page.locator('dialog .compare .program-name strong')).toHaveText([zh, zh])
  await page.keyboard.press('Escape')
  const language = page.locator('nav .language-picker select')
  await language.selectOption('en')
  await expect(titles.first()).toHaveText(en)
  await expect(rows.locator('.program-original')).toHaveCount(0)
  await language.selectOption('zh-CN')
  await find.fill('金融与智能科技方向')
  await expect(rows).toHaveCount(1)
  await page.setViewportSize({ width: 320, height: 650 })
  await expect(titles).toContainText('商业信息系统理学硕士')
  await expect(rows.locator('.program-original')).toContainText('Intelligent Technology Stream')
  expect(await rows.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
})
