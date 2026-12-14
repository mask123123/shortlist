import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test.use({ screenshot: 'off', video: 'off', trace: 'off' })

test('补录项目按校名显示校徽，切换语言和窄屏刷新后仍能区分各校区', async ({ page, baseURL }) => {
  const invite = process.env.INVITE_CODE
  const origin = new URL(baseURL || 'about:blank')
  if (!invite || !['localhost', '127.0.0.1'].includes(origin.hostname))
    throw Error('Use an isolated local server with INVITE_CODE')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const schools = [
    ['南洋理工大学', /^\/marks\/ntu\.png$/],
    ['新加坡国立大学', /^\/marks\/nus\.png$/],
    ['香港科技大学', /^\/marks\/hkust\.ico$/],
    ['香港科技大学（广州）', /^\/marks\/hkust-gz\.png$/],
    ['香港中文大学', /^\/marks\/cuhk\.png$/],
    ['香港中文大学（深圳）', /^\/marks\/cuhk-sz\.png$/],
    ['HKUST (GZ)', /^\/marks\/hkust-gz\.png$/],
    ['香港中文大學 (深圳)', /^\/marks\/cuhk-sz\.png$/],
    ['Nanyang Technological University, Singapore', /^\/marks\/ntu\.png$/],
    ['香港科技大学示例学院', null],
  ] as const

  await page.goto('/')
  expect(new URL(page.url()).origin).toBe(origin.origin)
  await click('有邀请码？创建账号')
  await page.locator('[name=name]').fill('Ava Example')
  await page.locator('[name=email]').fill('marks-' + randomUUID() + '@example.com')
  await page.locator('[name=password]').fill(randomUUID())
  await page.locator('[name=invite_code]').fill(invite)
  await click('创建账号')
  await click('直接填写档案')
  await click('确认并开始选校')
  await page.locator('nav').getByRole('button', { name: '我的申请', exact: true }).click()

  const dialog = page.getByRole('dialog')
  for (const [index, [school]] of schools.entries()) {
    await click('补录项目')
    await dialog.getByLabel('院校名称').fill(school)
    await dialog.getByLabel('项目名称').fill('Demo MSc ' + index)
    await click('添加个人项目')
    await expect(dialog).toBeHidden()
  }

  async function checkMarks() {
    for (const [index, [, asset]] of schools.entries()) {
      const mark = page
        .locator('.app-entry')
        .filter({ hasText: 'Demo MSc ' + index })
        .locator('.mark')
      await expect(mark).toHaveText('')
      if (!asset) {
        await expect(mark.locator('svg')).toBeVisible()
        continue
      }
      const image = mark.locator('img')
      await expect(image).toHaveAttribute('src', asset)
      await expect(image).toBeVisible()
      await image.evaluate((img: HTMLImageElement) => img.decode())
      expect(await mark.evaluate((el) => Math.min(el.clientWidth, el.clientHeight))).toBeGreaterThan(20)
    }
  }
  await checkMarks()
  await page.locator('nav .language-picker select').selectOption('en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await checkMarks()

  // A missing asset should not leave a broken image or expose arbitrary school text.
  await page.route('**/marks/ntu.png', (route) => route.abort())
  await page.reload()
  const first = page.locator('.app-entry').filter({ hasText: 'Demo MSc 0' })
  await expect(first.locator('.mark svg')).toBeVisible()
  await expect(first.locator('strong')).toHaveText('Nanyang Technological University')
  await expect(first.locator('.mark')).toHaveText('')
})
