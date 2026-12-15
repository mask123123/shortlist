import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { navigate } from './navigation'

test.use({ screenshot: 'off', video: 'off', trace: 'off' })

test('申请记录、面试、记忆、文稿版本、邮件与自动化联动', async ({ page: p, baseURL }) => {
  const invite = process.env.INVITE_CODE
  const origin = new URL(baseURL || 'about:blank')
  if (!invite || !['localhost', '127.0.0.1'].includes(origin.hostname))
    throw Error('Use an isolated local server with INVITE_CODE')
  const errors: string[] = []
  p.on('pageerror', (error) => errors.push(error.message))
  const button = (name: string) => p.getByRole('button', { name, exact: true })
  const click = async (name: string) => button(name).click()
  const nav = (title: string) => navigate(p, title)
  const download = async (name: string) => {
    const [file] = await Promise.all([p.waitForEvent('download'), click(name)])
    return readFile(await file.path())
  }

  await test.step('使用全新本地账号建档和添加申请', async () => {
    await p.goto('/')
    expect(new URL(p.url()).origin).toBe(origin.origin)
    await click('有邀请码？创建账号')
    await p.locator('[name="name"]').fill('Ada Chen')
    await p.locator('[name="email"]').fill('records-' + randomUUID() + '@example.com')
    await p.locator('[name="password"]').fill('local-' + randomUUID())
    await p.locator('[name="invite_code"]').fill(invite)
    await click('创建账号')
    await click('直接填写档案')
    await click('确认并开始选校')
    await p.getByLabel('搜索院校或项目').fill('hkust-msba')
    await p.locator('.program-main').click()
    await click('收藏项目')
    await expect(button('已收藏')).toBeVisible()
    await click('加入我的申请')
    await expect(p.locator('.pane')).toContainText('申请详情')
  })

  await test.step('独立记录进度，跟进推荐人，核对 Offer 中心', async () => {
    const tracker = p.locator('.sl-tracker')
    const expand = async (title: string) => tracker.locator('summary').filter({ hasText: title }).click()
    await expand('独立进度')
    await tracker.getByLabel('申请编号').fill('TEST-42')
    await tracker.getByLabel('申请递交').selectOption('submitted')
    await tracker.getByLabel('面试').selectOption('scheduled')
    await click('保存进度')
    await expect(p.getByText('申请进度已保存')).toBeVisible()
    await expand('推荐人矩阵')
    await click('添加推荐人')
    await tracker.getByLabel('推荐人姓名').fill('林老师')
    await tracker.getByLabel('联系邮箱').fill('reference@example.com')
    await tracker.getByLabel('推荐报告状态').selectOption('submitted')
    await click('保存推荐人')
    await expect(tracker).toContainText('学校已收 0/1')
    await tracker.getByRole('button', { name: '编辑', exact: true }).click()
    await tracker.getByLabel('推荐报告状态').selectOption('received')
    await click('保存推荐人')
    await expect(tracker).toContainText('学校已收 1/1')
    await expand('Offer 记录')
    await click('添加录取记录')
    await tracker.getByLabel('留位费').fill('5000')
    await tracker.getByLabel('币种').selectOption('HKD')
    const form = tracker.locator('.tr-record-form')
    await form.locator('[name="deadline"]').fill('2028-05-18')
    await form.locator('[name="conditions"]').fill('补交最终成绩单')
    await click('保存录取记录')
    await expect(tracker).toContainText('HKD 5,000')
    await nav('Offer 中心')
    const card = p.locator('article.card')
    for (const text of ['2028-05-18', 'HKD 5,000', '补交最终成绩单'])
      await expect(card).toContainText(text)
    await click('查看申请')
    await expand('独立进度')
    await expect(tracker.getByLabel('申请编号')).toHaveValue('TEST-42')
    await expect(tracker.getByLabel('面试')).toHaveValue('scheduled')
    await expect(tracker.getByLabel('申请结果')).toHaveValue('pending')
  })

  await test.step('保存面试回答并在知识库记录可引用经历', async () => {
    await nav('面试中心')
    await p.getByLabel('练习项目').selectOption('hkust-msba')
    await p.getByLabel('面试回答').fill('My interest in analytics began in the library.')
    await click('保存到文书工作台')
    await expect(p.getByText('已保存到文书工作台')).toBeVisible()
    await nav('知识库')
    await click('新建记忆')
    await p.getByLabel('记忆标题', { exact: true }).fill('图书馆项目')
    await p.getByLabel('记忆正文', { exact: true }).fill('I built a library dashboard.')
    await click('保存记忆')
    await expect(p.locator('.editor-back')).toContainText('已保存')
    await click('返回记忆列表')
    await expect(p.locator('.editor-item')).toContainText('图书馆项目')
    await nav('文书工作台')
    await expect(p.locator('.editor-item')).toContainText('面试练习 1')
  })

  await test.step('文稿历史保留与恢复、引用、Markdown 与 DOCX 往返', async () => {
    await click('新建文书')
    const body = p.getByLabel('文书正文', { exact: true })
    const versions = p.locator('.editor-version')
    const first = '## Intro\n\nI **write** about analytics.'
    await p.getByLabel('文书标题', { exact: true }).fill('Personal statement')
    await body.fill(first)
    await click('保存版本')
    await expect(versions).toHaveCount(1)
    await body.fill('Replacement draft')
    await click('保存版本')
    await expect(versions).toHaveCount(2)
    await versions.nth(1).click()
    await click('恢复为新版本')
    await expect(versions).toHaveCount(3)
    await expect(body).toHaveValue(first)
    await click('引用素材')
    await p.locator('.editor-reference summary').filter({ hasText: '图书馆项目' }).click()
    await click('插入正文')
    await click('预览')
    await expect(p.locator('.editor-preview strong')).toHaveText('write')
    await expect(p.locator('.editor-preview')).toContainText('I built a library dashboard.')
    await click('保存版本')
    await expect(p.locator('.editor-back')).toContainText('v4')
    const markdown = (await download('下载 MD')).toString()
    expect(markdown).toContain(first)
    expect(markdown).toContain('I built a library dashboard.')
    const buffer = await download('导出 DOCX')
    expect(buffer.subarray(0, 2).toString()).toBe('PK')
    await click('返回文书列表')
    await p
      .getByLabel('选择导入文稿')
      .setInputFiles({
        name: 'fromOutput.docx',
        buffer,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      })
    await expect(body).toHaveValue(/I \*\*write\*\* about analytics\./)
    await expect(body).toHaveValue(/I built a library dashboard\./)
    await click('保存版本')
    await expect(p.locator('.editor-back')).toContainText('v1')
    await click('返回文书列表')
    await expect(p.locator('.editor-item')).toHaveCount(3)
  })

  await test.step('导入与去重测试邮件，确认任务并标记完成', async () => {
    await nav('收件箱')
    const eml = {
      name: 'test.eml',
      mimeType: 'message/rfc822',
      buffer: Buffer.from(
        [
          'Subject: Interview Invitation',
          'From: School <admissions@example.edu>',
          'To: Student <student@example.com>',
          'Date: Tue, 18 May 2027 09:00:00 +0800',
          'Message-ID: <' + randomUUID() + '@example.edu>',
          'Content-Type: text/plain; charset=UTF-8',
          '',
          'Please confirm the interview by May 27, 2027.',
          '',
        ].join('\r\n'),
      ),
    }
    const input = p.getByLabel('选择 .eml 邮件')
    await expect(input).toBeEnabled()
    await input.setInputFiles(eml)
    const task = p.locator('.mail-task')
    await expect(task).toBeVisible()
    await input.setInputFiles(eml)
    await expect(p.getByText(/跳过 1 封重复邮件/)).toBeVisible()
    await task.getByLabel('关联申请').selectOption({ index: 1 })
    await task.getByLabel('任务名称').fill('确认面试时间')
    await task.getByLabel('截止日期').fill('2027-05-27')
    await click('创建任务')
    await expect(task).toContainText('已创建任务')
    await expect(task).toContainText('确认面试时间')
    await click('标记完成')
    await expect(button('恢复待办')).toBeVisible()
  })

  await test.step('自动化简报和截止提醒均生成可回看的记录', async () => {
    await nav('自动化')
    await click('生成今日简报')
    await expect(p.locator('.mail-auto-row').filter({ hasText: '上次运行' })).toHaveCount(1)
    await click('生成截止任务')
    await expect(p.locator('.mail-auto-row').filter({ hasText: '上次运行' })).toHaveCount(2)
    await click('运行记录')
    await expect(p.locator('.mail-history')).toHaveCount(2)
    await p.locator('.mail-history').first().click()
    await expect(p.locator('.pane')).toContainText('运行详情')
  })
  expect(errors).toEqual([])
})
