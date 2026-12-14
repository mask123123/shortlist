import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test.use({ locale: 'en-US', screenshot: 'off', video: 'off', trace: 'off' })

test('English setup, score simulation and application tracking keep the original profile values', async ({
  page: p,
  baseURL,
}) => {
  const invite = process.env.INVITE_CODE
  const origin = new URL(baseURL || 'about:blank')
  if (!invite || !['localhost', '127.0.0.1'].includes(origin.hostname))
    throw Error('Use an isolated local server with INVITE_CODE')
  const click = (name: string) => p.getByRole('button', { name, exact: true }).click()
  await p.goto('/')
  expect(new URL(p.url()).origin).toBe(origin.origin)
  await click('Have an invite? Create an account')
  await p.locator('[name="name"]').fill('Alex Example')
  await p.locator('[name="email"]').fill('english-' + randomUUID() + '@example.com')
  await p.locator('[name="password"]').fill('local-' + randomUUID())
  await p.locator('[name="invite_code"]').fill(invite)
  await click('Create account')

  await test.step('Switch languages during setup and keep the selected goals and entered data', async () => {
    const setup = p.locator('.ob-shell')
    const lang = setup.locator('.language-picker select')
    await click('Hong Kong')
    await lang.selectOption('zh-CN')
    await expect(setup.getByRole('button', { name: '香港', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await lang.selectOption('en')
    await click('Enter manually')
    await p.locator('#ob-major').fill('商业分析')
    await p.locator('#ob-ielts').fill('6')
    await p.locator('#ob-ielts_min').fill('5.5')
    await lang.selectOption('zh-CN')
    await expect(p.locator('#ob-ielts')).toHaveValue('6')
    await lang.selectOption('en')
    await expect(p.locator('#ob-major')).toHaveValue('商业分析')
    const sent = p.waitForRequest(
      (req) => req.method() === 'PUT' && req.url().endsWith('/api/v1/profile'),
    )
    await click('Find programs')
    expect((await sent).postDataJSON()).toMatchObject({
      countries: ['Hong Kong'],
      target_degree: '授课型硕士',
      intake: '2027 Fall',
      major: '商业分析',
      ielts: 6,
      ielts_min: 5.5,
    })
  })
  await test.step('Compare IELTS scores, reset the simulation and add a program', async () => {
    await expect(p.locator('.program')).toHaveCount(106)
    await p.getByLabel('Search schools or programs').fill('hkust-msba')
    await p.locator('.program-main').click()
    const result = p.locator('.fit')
    await expect(p.locator('.checks')).not.toContainText(/[\p{Script=Han}]/u)
    await expect(result).toContainText('Short by 0.5')
    await click('Simulate scores')
    await p.getByRole('dialog').locator('input[name="ielts"]').fill('7')
    await click('Apply simulation')
    await expect(result).not.toContainText('Short by 0.5')
    await click('Reset scores')
    await expect(result).toContainText('Short by 0.5')
    const command = p.getByLabel('Program assistant', { exact: true })
    await command.fill("Don't save this program")
    await command.press('Enter')
    await expect(p.getByText(/Favorites unchanged/)).toBeVisible()
    await command.fill('Save this program')
    await command.press('Enter')
    await expect(p.getByRole('button', { name: 'Saved', exact: true })).toBeVisible()
    await click('Add to applications')
  })
  await test.step('English application tracking uses stable submission codes', async () => {
    const tracker = p.locator('.sl-tracker')
    await tracker.locator('summary').filter({ hasText: 'Track progress' }).click()
    const submission = tracker.locator('select').filter({ has: p.locator('option[value="submitted"]') })
    await submission.selectOption('submitted')
    await click('Save progress')
    await expect(p.getByText('Application progress saved', { exact: true })).toBeVisible()
    await expect(submission).toHaveValue('submitted')
  })
})
