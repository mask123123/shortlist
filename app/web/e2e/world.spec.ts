import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { navigate } from './navigation'

test('Find, save and track a QS degree, then confirm persistence on mobile', async ({
  page: p,
  baseURL,
}) => {
  const invite = process.env.INVITE_CODE
  if (!invite || !baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname))
    throw Error('Isolated local test deployment required')
  const button = (name: string) => p.getByRole('button', { name, exact: true })
  await p.goto('/')
  await button('有邀请码？创建账号').click()
  for (const [key, value] of Object.entries({
    name: 'Test',
    email: 'world-' + randomUUID() + '@example.com',
    password: randomUUID(),
    invite_code: invite,
  }))
    await p.locator('[name=' + key + ']').fill(value)
  await button('创建账号').click()
  await button('直接填写档案').click()
  await button('确认并开始选校').click()
  await button('QS 全球前 100').click()
  await expect(p.locator('.world-schools button')).toHaveCount(103)
  const rows = p.locator('.world-course')
  await expect(rows).toHaveCount(24)
  await p.screenshot({ path: 'test-results/review/world.png' })
  await button('下一页').click()
  await expect(p.locator('.world-pages')).toContainText('25–48')
  await button('上一页').click()
  await p.getByLabel('国家或地区', { exact: true }).selectOption('United Kingdom')
  await p.locator('.world-schools button').filter({ hasText: '伦敦大学学院' }).click()
  await p.getByLabel('搜索全球院校或项目').fill('machine learning')
  await expect(rows.first().locator('h3')).toContainText(/machine learning/i)
  const first = rows.first()
  const title = await first.locator('h3').innerText()
  await expect(first.locator('a').first()).toHaveAttribute('href', /^https:\/\/www\.ucl\.ac\.uk\//)
  await first.getByRole('button', { name: '收藏', exact: true }).click()
  await expect(first.getByRole('button', { name: '已收藏' })).toBeVisible()
  await first.getByRole('button', { name: '加入申请清单' }).click()
  await expect(p.locator('.sl-tracker')).toBeVisible()
  await p.reload()
  await expect(p.locator('main')).toContainText(title)
  await navigate(p, '我的收藏')
  await expect(p.locator('.program')).toContainText(title)
  await p
    .locator('nav')
    .getByRole('button', { name: /选校中心/ })
    .click()
  await expect(p.locator('.program')).toHaveCount(106)
  await p.setViewportSize({ width: 390, height: 844 })
  await button('QS 全球前 100').click()
  await p.getByLabel('选择院校', { exact: true }).selectOption('ucl.ac.uk')
  await p.getByLabel('搜索全球院校或项目').fill('machine learning')
  await expect(first.getByRole('button', { name: '查看申请' })).toBeVisible()
  await expect(first.getByRole('button', { name: '已收藏' })).toBeVisible()
  expect(await p.locator('.world-results').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(
    true,
  )
  await p.screenshot({ path: 'test-results/review/world-mobile.png' })
  await first.getByRole('button', { name: '已收藏' }).click()
  await expect(first.getByRole('button', { name: '收藏', exact: true })).toBeVisible()
  await expect(first.getByRole('button', { name: '查看申请' })).toBeVisible()
  await button('打开导航').click()
  await p.locator('nav .language-picker select').first().selectOption('en')
  await p.keyboard.press('Escape')
  await expect(p.locator('.world h1')).toHaveText('QS World Top 100')
  await expect(p.locator('.world')).not.toContainText('收藏')
  await expect(p.locator('.world-course').first()).toContainText('View application')
})
