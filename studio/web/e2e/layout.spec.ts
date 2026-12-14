import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { navigate } from './navigation'

// Keep invitation details out of traces. Only capture synthetic post-login screens on demand.
test.use({ channel: 'chrome', trace: 'off', video: 'off', screenshot: 'off', actionTimeout: 9000 })
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const tabs = [
  '工作台',
  '收件箱',
  '日历',
  '选校中心',
  '我的收藏',
  '官网监控',
  '我的申请',
  'Offer 中心',
  '网申浏览器',
  '文书工作室',
  '面试中心',
  '材料库',
  '知识库',
  '自动化',
  'AI 与技能',
  '录取动态',
  '设置',
]

async function visit(p: Page, title: string) {
  await navigate(p, title)
  if (title !== '设置') await expect(p.locator('nav button[aria-current=page]')).toContainText(title)
  const heading = title === '工作台' ? /，/ : title === '设置' ? '账号与设置' : title
  await expect(p.locator('main .center h1')).toContainText(heading)
  await expect(p.locator('nav.opened')).toHaveCount(0)
}

test('Chrome 全模块布局与窄屏导航、键盘和详情可达性', async ({ page: p, baseURL }, info) => {
  test.setTimeout(160000)
  const origin = new URL(baseURL || 'about:blank')
  const invite = process.env.INVITE_CODE
  if (!invite || !['127.0.0.1', 'localhost'].includes(origin.hostname))
    throw new Error('Use an isolated local server with INVITE_CODE')
  const issues = new Set<string>()
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.name))
  p.on('response', (r) => {
    if (r.status() >= 500) errors.push(r.status() + ' ' + new URL(r.url()).pathname)
  })
  await p.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin.origin ? r.continue() : r.abort(),
  )

  async function check(label: string) {
    const width = p.viewportSize()!.width
    const findings = await p.evaluate(async () => {
      await document.fonts.ready
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
      const result: string[] = []
      const selector = (el: Element) =>
        el.tagName.toLowerCase() + (el.classList.length ? '.' + [...el.classList].join('.') : '')
      const roots = document.querySelectorAll<HTMLElement>(
        'html,.auth,.ob-main,.shell,.sidebar,.nav-list,.stage,.center,.pane,dialog',
      )
      for (const el of roots) {
        if (!el.getClientRects().length) continue
        const rect = el.getBoundingClientRect()
        if (el.scrollWidth - el.clientWidth > 2) {
          const offenders = [...el.querySelectorAll<HTMLElement>('*')]
            .filter((child) => {
              const box = child.getBoundingClientRect()
              return box.width > 2 && box.right > rect.right + 2 && !child.matches('.sr')
            })
            .map(selector)
          result.push(
            selector(el) +
              ' overflow ' +
              (el.scrollWidth - el.clientWidth) +
              ' ' +
              [...new Set(offenders)].slice(0, 4).join(','),
          )
        }
        if (el.matches('.center,.nav-list,.pane,.ob-main')) {
          if (rect.height < 70 || rect.width < 125 || el.innerText.trim().length < 2)
            result.push(selector(el) + ' collapsed')
          if (rect.left < -1 || rect.right > innerWidth + 1) result.push(selector(el) + ' offscreen')
          if (el.scrollHeight > el.clientHeight + 8) {
            const top = el.scrollTop
            el.scrollTop = el.scrollHeight
            if (el.scrollTop + el.clientHeight + 2 < el.scrollHeight)
              result.push(selector(el) + ' cannot scroll')
            el.scrollTop = top
          }
        }
      }
      const elements = document.querySelectorAll<HTMLElement>(
        'button,input:not([type=hidden]),textarea,select,a[href]',
      )
      for (const el of elements) {
        if (!el.getClientRects().length || el.closest('nextjs-portal')) continue
        const name =
          el.innerText.trim() ||
          el.getAttribute('aria-label') ||
          el.getAttribute('aria-labelledby') ||
          el.title ||
          el.querySelector('img[alt]')?.getAttribute('alt') ||
          el.closest('label')?.innerText.trim() ||
          ('labels' in el && (el as HTMLInputElement).labels?.length)
        if (!name) result.push('unnamed ' + selector(el.parentElement!) + '> ' + selector(el))
      }
      return [...new Set(result)]
    })
    findings.forEach((f) => issues.add(width + ' ' + label + ' ' + f))
    if (process.env.LAYOUT_REVIEW && label !== '登录' && label !== '注册') {
      await p.screenshot({ path: info.outputPath(width + '-' + label + '.png'), animations: 'disabled' })
    }
  }

  await p.setViewportSize({ width: 320, height: 640 })
  await p.goto('/')
  expect(new URL(p.url()).origin).toBe(origin.origin)
  await expect(button(p, '登录')).toBeVisible()
  await check('登录')
  await button(p, '有邀请码？创建账号').click()
  await check('注册')
  await p.locator('[name="name"]').fill('Ada LongApplicationProfileName')
  await p.locator('[name="email"]').fill('layout-' + randomUUID() + '@example.com')
  await p.locator('[name="password"]').fill(randomUUID())
  await p.locator('[name="invite_code"]').fill(invite)
  await button(p, '创建账号').click()
  await expect(p.locator('.ob-shell')).toBeVisible()
  await check('申请目标')
  await button(p, '下一步').click()
  await expect(p.getByLabel('选择申请材料', { exact: true })).toBeAttached()
  await check('本机导入')
  await p.getByLabel('选择申请材料', { exact: true }).setInputFiles({
    name: 'application-profile-and-personal-statement-draft.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('专业：商业分析'),
  })
  await p.getByRole('button', { name: /识别 1 份文件/ }).click()
  await expect(button(p, '确认并开始选校')).toBeVisible()
  await check('档案确认')
  await button(p, '确认并开始选校').click()
  await p.getByLabel('搜索院校或项目').fill('hkust-msba')
  await p.locator('.program-main').click()
  await expect(p.locator('.pane.shown')).toBeVisible()
  await check('项目详情')
  await button(p, '收藏项目').click()
  await expect(button(p, '已收藏')).toBeVisible()
  await button(p, '加入我的申请').click()
  await expect(p.locator('.pane')).toContainText('申请详情')
  await p.locator('.sl-tracker summary').first().click()
  await check('申请详情')
  await button(p, '关闭详情').click()
  await expect(p.locator('.pane.shown')).toHaveCount(0)
  await visit(p, '工作台')
  await button(p, '新建待办').click()
  await expect(p.getByRole('dialog')).toBeVisible()
  await check('新建待办')
  await p.getByLabel('待办事项').fill('SubmitApplicationBeforeTheLongDeadlineAndVerifyStatus')
  await button(p, '保存待办').click()
  await expect(p.getByRole('dialog')).toHaveCount(0)

  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [1024, 768],
    [1081, 800],
    [1440, 930],
  ]) {
    await p.setViewportSize({ width, height })
    await p.emulateMedia({
      colorScheme: width === 390 || width === 1081 ? 'dark' : 'light',
      reducedMotion: 'reduce',
    })
    if (width < 820) {
      await button(p, '打开导航').focus()
      await p.keyboard.press('Enter')
      await expect(button(p, '关闭菜单')).toBeVisible()
      await check('移动导航')
      await button(p, '关闭菜单').click()
    }
    for (const tab of tabs) {
      await visit(p, tab)
      await check(tab)
      if (tab === '材料库') {
        await button(p, '本机加密备份与恢复').click()
        await expect(button(p, '下载加密备份')).toBeEnabled()
        await check('备份')
        await p.locator('.center .app-entry').first().click()
        await expect(p.locator('.pane')).toBeVisible()
        await check('文件详情')
        await button(p, '关闭详情').click()
      }
      if (tab === '文书工作室' || tab === '知识库') {
        const kind = tab === '知识库' ? '记忆' : '文书'
        await button(p, '新建' + kind).click()
        await expect(p.getByLabel(kind + '正文', { exact: true })).toBeVisible()
        await check(kind + '编辑')
        await button(p, '返回' + kind + '列表').click()
      }
    }
    await button(p, '编辑档案').click()
    await expect(button(p, '取消编辑')).toBeVisible()
    await check('编辑档案')
    await button(p, '取消编辑').click()
    await expect(p.locator('.shell')).toBeVisible()
  }
  expect(errors).toEqual([])
  expect([...issues]).toEqual([])
})
