import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { navigate } from './navigation'

test.use({ locale: 'en-US', screenshot: 'off', video: 'off', trace: 'off' })

test('Shortlist keeps a linked essay editable and stops prefill at review', async ({
  page,
  baseURL,
}) => {
  const invite = process.env.INVITE_CODE
  if (!invite || !['127.0.0.1', 'localhost'].includes(new URL(baseURL || 'about:blank').hostname))
    throw Error('Use an isolated local server')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const result = await page.request.post('/api/v1/auth/register', {
    data: {
      name: 'Example',
      email: randomUUID() + '@example.com',
      password: randomUUID(),
      invite_code: invite,
    },
  })
  expect(result.ok()).toBeTruthy()
  expect(
    (
      await page.request.put('/api/v1/profile', {
        data: { name: 'Example', major: 'Mathematics', onboarded: true },
      })
    ).ok(),
  ).toBeTruthy()
  await page.goto('/?program=hkust-msba')
  await expect(page.locator('.pane')).toContainText('Business Analytics')
  await button('Add to applications').click()
  await expect(page.locator('.sl-tracker')).toBeAttached()
  await navigate(page, 'Writing workspace')
  await button('New Essay').click()
  await page.getByLabel('Linked application', { exact: true }).selectOption({ index: 1 })
  await button('Start from profile').click()
  await page.getByLabel('Experience', { exact: true }).fill('I checked an estimate.')
  await button('Insert editable draft').click()
  const essay = page.getByLabel('Essay body')
  await expect(essay).toHaveValue(/Mathematics/)
  await essay.fill((await essay.inputValue()) + ' Edited.')
  await button('Save version').click()
  await expect(page.getByText(/Saved · v1/).first()).toBeVisible()
  await navigate(page, 'Application browser')
  await button('Demo prefill').click()
  const form = page.getByRole('dialog')
  await expect(form.locator('textarea')).toHaveValue(/Edited\./)
  await button('Review form').click()
  await expect(form.getByRole('status')).toContainText('University')
  await expect(form.getByRole('button', { name: /submit/i })).toHaveCount(0)
  await button('Close').click()
  await navigate(page, 'Settings')
  const section = page.locator('.advisor-settings')
  await section.locator('summary').click()
  await section.locator('select').selectOption('Finance')
  await button('简体中文').click()
  await expect(section.locator('select')).toHaveValue('Finance')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await button('English').click()
  await navigate(page, 'AI & skills')
  await button('Model settings').click()
  await expect(page.locator('.hub')).toContainText('Nebius Token Factory')
})

test('live preferences keep consent separate from the old snapshot', async ({ page, baseURL }) => {
  const invite = process.env.INVITE_CODE
  if (!invite || !['127.0.0.1', 'localhost'].includes(new URL(baseURL || 'about:blank').hostname))
    throw Error('Use an isolated local server')
  const result = await page.request.post('/api/v1/auth/register', {
    data: {
      name: 'Example',
      email: randomUUID() + '@example.com',
      password: randomUUID(),
      invite_code: invite,
    },
  })
  expect(result.ok()).toBeTruthy()
  expect(
    (
      await page.request.put('/api/v1/profile', {
        data: {
          major: 'Math',
          countries: ['Hong Kong'],
          budget: 420000,
          budget_currency: 'HKD',
          onboarded: true,
        },
      })
    ).ok(),
  ).toBeTruthy()
  const grants: unknown[] = []
  const code = 'SL-' + 'C'.repeat(32)
  await page.route('**/api/v1/sharing/local', (route) => route.fulfill({ json: { code } }))
  await page.route('**/api/v1/sharing', (route) => {
    if (route.request().method() === 'POST') grants.push(route.request().postDataJSON())
    return route.fulfill({
      json: {
        local: true,
        can_sync: true,
        linked: !!grants.length,
        preferences: grants.length ? ['countries', 'budget'] : [],
      },
    })
  })
  await page.goto('/#settings')
  const section = page.locator('.advisor-settings')
  await section.getByRole('button', { name: 'LINK' }).click()
  await section.getByLabel('Major · Math', { exact: true }).check()
  await section.getByLabel('Regions · Hong Kong').check()
  const consent = section.getByLabel('Use the selected')
  await consent.check()
  await section.getByLabel('Total tuition limit').check()
  await expect(consent).not.toBeChecked()
  await consent.check()
  await section.getByRole('button', { name: 'Connect preferences' }).click()
  await expect(section).toContainText('Connected · live preferences')
  expect(grants).toEqual([
    { code, consent: true, live: false, fields: {}, preferences: ['countries', 'budget'] },
  ])
})
