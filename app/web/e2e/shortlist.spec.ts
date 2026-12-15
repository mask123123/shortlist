import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test.use({ screenshot: 'off', video: 'off', trace: 'off' })

test('Shortlist 导航、快捷搜索、草稿保护、折叠偏好和手机菜单', async ({ page: p, baseURL }) => {
  const invite = process.env.INVITE_CODE
  if (!invite || !baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname))
    throw Error('Use an isolated local deployment')
  const register = async () => {
    const result = await p.request.post('/api/v1/auth/register', {
      data: {
        name: 'Workspace Test',
        email: randomUUID() + '@example.com',
        password: randomUUID(),
        invite_code: invite,
      },
    })
    expect(result.ok()).toBe(true)
    expect(
      (
        await p.request.put('/api/v1/profile', { data: { name: 'Workspace Test', onboarded: true } })
      ).ok(),
    ).toBe(true)
    await p.goto('/#home')
    await expect(p.locator('.dashboard')).toBeVisible()
  }
  const nav = p.locator('nav.sidebar')
  const button = (name: string) => p.getByRole('button', { name, exact: true })
  const more = nav.locator('[data-more-tools]')
  const routes = nav.locator('[data-route]')
  const search = p.getByRole('combobox', { name: '搜索功能' })
  const launcher = p.locator('dialog.launcher')
  await register()
  const application = await p.request.post('/api/v1/applications', {
    data: { slug: 'hkust-msba', deadline: '2099-05-01' },
  })
  expect(application.ok()).toBe(true)
  await p.reload()
  const deadline = p.locator('.next-deadline')
  await expect(deadline).toContainText('香港科技大学')
  await expect(deadline.locator('time')).toHaveAttribute('datetime', '2099-05-01')
  await deadline.click()
  await expect(p.locator('.pane')).toContainText('申请详情')
  await nav.locator('[data-route="home"]').click()
  await expect(routes).toHaveCount(8)
  await more.click()
  await expect(routes).toHaveCount(16)
  await p.reload()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await nav.locator('[data-route="memory"]').click()
  await more.click()
  await expect(routes).toHaveCount(9)
  await expect(nav.locator('[aria-current=page]')).toHaveText('知识库')
  await button('折叠侧栏').click()
  await p.reload()
  await expect(nav).toHaveClass(/compact-rail/)
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await p.keyboard.press('Meta+\\')
  await expect(nav).not.toHaveClass(/compact-rail/)
  await p.keyboard.press('Meta+k')
  await expect(search).toBeFocused()
  await search.fill('no-such-tool')
  await expect(launcher.getByRole('option')).toHaveCount(0)
  await search.fill('')
  await search.press('ArrowDown')
  await expect(search).toHaveAttribute('aria-activedescendant', 'quick-mail')
  await search.press('ArrowUp')
  await search.press('Enter')
  await expect(p.locator('.dashboard')).toBeVisible()
  await expect(routes).toHaveCount(8)
  await p.locator('.summary button').nth(2).click()
  await expect(p.locator('#task-heading')).toBeFocused()
  await button('申请简报').click()
  await p.keyboard.press('Control+k')
  await expect(launcher).toHaveCount(0)
  await p.keyboard.press('Escape')
  await button('新建待办').click()
  await p.getByLabel('待办事项').fill('Review transcript')
  await button('保存待办').click()
  await button('编辑待办 Review transcript').click()
  await expect(p.getByLabel('待办事项')).toHaveValue('Review transcript')
  await p.keyboard.press('Escape')

  await button('搜索功能').click()
  await search.fill('xhs')
  await launcher.getByRole('option', { name: '录取动态' }).click()
  await expect(nav.locator('[aria-current=page]')).toHaveText('录取动态')
  await nav.locator('[data-route="writer"]').click()
  await button('新建文书').click()
  const content = p.getByLabel('文书正文', { exact: true })
  await content.fill('Unsaved draft')
  await button('折叠侧栏').click()
  await p.keyboard.press('Control+k')
  await search.fill('home')
  let warned = false
  p.once('dialog', async (d) => {
    warned = d.message().includes('未保存')
    await d.dismiss()
  })
  await search.press('Enter')
  expect(warned).toBe(true)
  await expect(search).toBeFocused()
  await search.press('Escape')
  await expect(content).toHaveValue('Unsaved draft')

  await p.setViewportSize({ width: 390, height: 740 })
  await button('打开导航').click()
  await expect(nav.locator('footer')).toBeInViewport({ ratio: 0.99 })
  await expect(nav.locator('[data-route="home"] .nav-label')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(button('打开导航')).toBeFocused()
  await button('打开导航').click()
  p.once('dialog', async (d) => {
    await d.accept()
  })
  await nav.locator('[data-route="home"]').click()
  await expect(nav).toBeHidden()
  await expect(p.locator('.dashboard')).toBeVisible()
  await p.setViewportSize({ width: 1190, height: 820 })
  await expect(nav).toHaveClass(/compact-rail/)
  await more.click()
  await p.goto('about:blank')
  await p.context().clearCookies()
  await register()
  await expect(nav).not.toHaveClass(/compact-rail/)
  await expect(routes).toHaveCount(8)
})
