import { test, expect, type Page } from '@playwright/test'

test.use({ screenshot: 'off', trace: 'off', video: 'off', serviceWorkers: 'block' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function settings(page: Page, baseURL: string | undefined, desktop = true) {
  const origin = new URL(baseURL || 'about:blank')
  if (!['localhost', '127.0.0.1'].includes(origin.hostname)) throw Error('Use an isolated local server')
  if (desktop)
    await page.addInitScript(() =>
      Object.defineProperty(window, 'shortlist', { value: { showLocalInvite: async () => {} } }),
    )
  const account = { login: 'demo-dev', id: 87 }
  const user = { name: 'Sample', id: 4, email: 'sample@example.invalid' }
  const profile = { name: user.name, email: user.email, onboarded: true, intake: '2027 Fall' }
  const actions: string[] = []
  let linked = false
  let swapped = false
  const status = () => ({
    account: linked ? account : null,
    available: true,
    connected: linked,
    checked_at: null,
  })
  await page.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin.origin) return route.abort()
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const path = url.pathname.slice('/api/v1'.length)
    const send = (json: unknown) => route.fulfill({ json })
    if (path.startsWith('/github')) actions.push(req.method() + ' ' + path)
    if (req.method() === 'GET') {
      if (path === '/auth/me') return send(user)
      if (path === '/profile') return send(profile)
      if (path === '/integrations') return send({ grants: [], events: [], scopes: [] })
      if (path === '/coaching')
        return send({ skills: [], providers: [], balance: 0, ledger: [], logs: [] })
      if (path === '/github') return send(status())
      return send([])
    }
    expect(req.headers()['x-shortlist-user']).toBe(String(user.id))
    if (req.method() === 'POST') {
      if (path === '/github/inspect') return send(account)
      if (path === '/github/connect') {
        expect(req.postDataJSON()).toEqual({ id: account.id })
        linked = true
        return send(status())
      }
      if (path === '/github/repositories') {
        expect(req.postDataJSON()).toEqual({})
        return send({
          account: swapped ? { id: 58, login: 'another' } : account,
          truncated: false,
          checked_at: '2026-05-01T12:00:00Z',
          repositories: [
            { id: 1, name: 'open-lab', private: false, language: 'Python' },
            { id: 2, name: 'study-project', private: true, language: 'Swift' },
          ],
        })
      }
    }
    if (req.method() === 'DELETE' && path === '/github') {
      linked = false
      return send(status())
    }
    throw Error('Unexpected request')
  })
  await page.goto('/#skills')
  await button(page, '设置').click()
  await expect(page.getByText('账号与设置', { exact: true })).toBeVisible()
  return {
    actions,
    swap: () => {
      swapped = true
    },
  }
}

test('Mac 绑定需确认，支持筛选本人仓库并拦截身份变更，解绑前可取消', async ({ page, baseURL }) => {
  const state = await settings(page, baseURL)
  await button(page, '识别 GitHub 账号').click()
  await expect(page.getByText('@demo-dev', { exact: true })).toBeVisible()
  expect(state.actions[0]).toBe('GET /github')
  expect(state.actions.filter((k) => k !== 'GET /github')).toEqual(['POST /github/inspect'])
  await button(page, '确认绑定').click()
  await button(page, '查看仓库').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('article')).toHaveCount(2)
  await dialog.getByLabel('仓库可见性').selectOption('private')
  await expect(dialog.locator('article')).toHaveText([/study-project/])
  await dialog.getByLabel('仓库可见性').selectOption('')
  await dialog.getByLabel('搜索仓库').fill('python')
  await expect(dialog.locator('article')).toHaveText([/open-lab/])
  await button(page, '关闭').click()
  state.swap()
  await button(page, '查看仓库').click()
  await expect(page.locator('.gh-connect').getByRole('alert')).toContainText('账号已更换')
  await expect(dialog).not.toBeVisible()
  await button(page, '解除绑定').click()
  await button(page, '取消').click()
  await button(page, '解除绑定').click()
  await button(page, '确认解除').click()
  await expect(button(page, '识别 GitHub 账号')).toBeVisible()
  expect(state.actions.filter((k) => k !== 'GET /github').slice(1)).toEqual([
    'POST /github/connect',
    'POST /github/repositories',
    'POST /github/repositories',
    'DELETE /github',
  ])
})

test('普通浏览器不会读取本机 GitHub 登录', async ({ page, baseURL }) => {
  const state = await settings(page, baseURL, false)
  await expect(page.locator('.gh-connect')).toHaveCount(0)
  expect(state.actions).toEqual([])
})
