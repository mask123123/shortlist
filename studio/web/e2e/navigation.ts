import { expect, type Page } from '@playwright/test'

// Navigate through the same disclosure and drawer a student sees. Wait for
// onboarding to finish before deciding whether the small-screen menu is needed.
export async function navigate(page: Page, title: string) {
  const sidebar = page.locator('nav.sidebar')
  await expect(sidebar).toBeAttached()
  if (await page.locator('.mobilebar').isVisible()) {
    await page.getByRole('button', { name: /^(打开导航|Open navigation)$/ }).click()
    await expect(sidebar.getByRole('button', { name: /^(关闭菜单|Close menu)$/ })).toBeVisible()
  }
  const item = sidebar.getByRole('button', { name: new RegExp('^' + title) })
  const more = sidebar.locator('button[data-more-tools]')
  if (!(await item.isVisible()) && (await more.getAttribute('aria-expanded')) === 'false') {
    await more.click()
    await expect(more).toHaveAttribute('aria-expanded', 'true')
  }
  await item.click()
}
