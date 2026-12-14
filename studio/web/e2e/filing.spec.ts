import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'

test.use({ trace: 'off', video: 'off', screenshot: 'off' })
const click = (page: Page, text: string) => page.getByRole('button', { name: text, exact: true }).click()
const nav = (page: Page, title: string) =>
  page
    .locator('nav')
    .getByRole('button', { name: new RegExp('^' + title) })
    .click()

async function enter(page: Page, baseURL?: string) {
  const invite = process.env.INVITE_CODE
  if (!invite || !baseURL || !['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname))
    throw Error('Use an isolated loopback fixture')
  const origin = new URL(baseURL).origin
  await page.route(/^https?:\/\//, (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
  )
  await page.goto('/')
  await click(page, '有邀请码？创建账号')
  await page.locator('[name="name"]').fill('Sample')
  await page.locator('[name="email"]').fill('filing-' + randomUUID() + '@example.com')
  await page.locator('[name="password"]').fill(randomUUID())
  await page.locator('[name="invite_code"]').fill(invite)
  await click(page, '创建账号')
}

async function folder() {
  const root = await mkdtemp(join(tmpdir(), 'shortlist-material-'))
  const dir = join(root, 'Application')
  const docx = zipSync({
    'word/document.xml': strToU8(
      '<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>Letter of recommendation</w:t></w:r></w:p><w:p><w:r><w:t>LOCAL-RL-ONLY</w:t></w:r></w:p></w:body></w:document>',
    ),
  })
  const files: [string, string | Uint8Array][] = [
    ['CV.txt', 'Curriculum Vitae\nLOCAL-CV-ONLY'],
    ['PS/statement.txt', 'LOCAL-PS-ONLY\n' + 'Test '.repeat(1000) + 'END-OF-FILE'],
    ['PS/duplicate.txt', 'LOCAL-PS-ONLY\n' + 'Test '.repeat(1000) + 'END-OF-FILE'],
    ['Financial_Technology/International Studies.txt', 'Statement of Purpose\nLOCAL-SOP-ONLY'],
    ['RL/letter.docx', docx],
    ['result.txt', 'Conditional offer of admission\nLOCAL-OFFER-ONLY'],
    ['.hidden/secret.txt', 'Ignored'],
    ['credentials/PS.txt', 'Ignored credentials'],
    ['backup/CV.txt', 'Ignored backup'],
    ['scripts/task.txt', 'Ignored script'],
    ['PS/old.py', 'print(123)'],
    ['PS/old-copy.txt', 'password: synthetic-only'],
    ['护照.txt', 'Sensitive'],
  ]
  for (const [name, body] of files) {
    const file = join(dir, name)
    await mkdir(join(file, '..'), { recursive: true })
    await writeFile(file, body)
  }
  return { root, dir }
}

test('文件夹按路径和本机正文分发，打开全文、保存、关联及再识别均不冒用录取状态', async ({
  page: p,
  baseURL,
}) => {
  const { root, dir } = await folder()
  const errors: string[] = []
  const payloads: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api/'))
      payloads.push(r.postData() || '')
  })
  try {
    await enter(p, baseURL)
    await click(p, '下一步')
    await p.getByLabel('选择申请材料文件夹', { exact: true }).setInputFiles(dir)
    await click(p, '在本机识别未分类文件')
    await p.getByRole('button', { name: /识别 \d+ 份文件/ }).click()
    await expect(p.getByText(/文书工作室将显示 4 份/)).toBeVisible()
    await click(p, '确认并开始选校')
    await nav(p, '材料库')
    await expect(p.locator('.app-entry')).toHaveCount(5)
    const category = p.getByLabel('按材料分类筛选')
    for (const type of ['CV', 'PS', 'RL', 'SOP', 'Offer']) {
      await category.selectOption(type)
      await expect(p.locator('.app-entry')).toHaveCount(1)
    }
    await category.selectOption('')
    expect(JSON.stringify(payloads)).not.toMatch(
      /LOCAL-|END-OF-FILE|synthetic-only|护照|\.hidden|backup\/|PS\//,
    )
    await nav(p, '文书工作室')
    await expect(p.locator('.filing-drafts .editor-item')).toHaveCount(4)
    await p.locator('.filing-drafts .editor-item').filter({ hasText: 'letter.docx' }).click()
    await expect(p.getByLabel('文书正文')).toHaveValue(/LOCAL-RL-ONLY/)
    await expect(p.getByLabel('文书类型')).toHaveValue('RL')
    await click(p, '返回文书列表')
    await p.locator('.filing-drafts .editor-item').filter({ hasText: '个人陈述 PS' }).click()
    const field = p.getByLabel('文书正文')
    await expect(field).toHaveValue(/END-OF-FILE$/)
    expect(JSON.stringify(payloads)).not.toContain('LOCAL-')
    await field.fill((await field.inputValue()) + '\nRevised')
    await click(p, '保存版本')
    await expect(p.getByText('已保存 · v1', { exact: true })).toBeVisible()
    await click(p, '返回文书列表')
    await expect(p.locator('.filing-drafts .editor-item')).toHaveCount(3)
    await expect(p.locator('.editor-item')).toHaveCount(4)
    const essays = await (await p.request.get('/api/v1/essays')).json()
    expect(essays).toHaveLength(1)
    expect(essays[0].source_document_id).toBeTruthy()
    expect(essays[0].content).toContain('Revised')
    await p.getByLabel('选择导入文稿').setInputFiles(join(dir, 'PS/statement.txt'))
    await expect(p.getByLabel('文书正文')).toHaveValue(/Revised$/)
    await expect(p.getByRole('button', { name: '保存版本' })).toBeDisabled()
    await click(p, '返回文书列表')
    await nav(p, 'Offer 中心')
    await expect(p.getByText(/待核对通知书/)).toBeVisible()
    await click(p, '本机预览')
    await expect(p.getByRole('dialog')).toContainText('LOCAL-OFFER-ONLY')
    await p.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).last().click()
    expect(await (await p.request.get('/api/v1/offers')).json()).toEqual([])
    expect(await (await p.request.get('/api/v1/applications')).json()).toEqual([])
    const created = await (
      await p.request.post('/api/v1/applications', { data: { slug: 'hkust-msba' } })
    ).json()
    await p.reload()
    await p.getByLabel('关联申请 result.txt').selectOption(String(created.id))
    await click(p, '关联这份通知书')
    await expect(p.getByRole('button', { name: /已关联/ })).toBeVisible()
    const app = await (await p.request.get('/api/v1/applications/' + created.id)).json()
    expect(app.documents).toHaveLength(1)
    expect(app.decision_status).toBe('pending')
    expect(await (await p.request.get('/api/v1/offers')).json()).toEqual([])
    expect(JSON.stringify(payloads)).not.toMatch(/LOCAL-OFFER-ONLY|LOCAL-RL-ONLY|LOCAL-CV-ONLY/)
    await nav(p, '材料库')
    await category.selectOption('Offer')
    await p.getByLabel('修改材料分类').selectOption('其他材料')
    await expect(p.getByText('材料分类已更新')).toBeVisible()
    await click(p, '重新识别分类')
    await expect(p.getByLabel('分类 result.txt')).toHaveValue('Offer')
    await click(p, '更新分类 1 份')
    await expect(p.getByRole('dialog')).toHaveCount(0)
    await category.selectOption('Offer')
    await expect(p.locator('.app-entry')).toHaveCount(1)
    expect(errors).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('材料库导入文件夹先预览，确认后去重并保留已保存原件', async ({ page: p, baseURL }) => {
  const { root, dir } = await folder()
  try {
    await enter(p, baseURL)
    await click(p, '直接填写档案')
    await click(p, '确认并开始选校')
    await nav(p, '材料库')
    for (let attempt = 0; attempt < 2; attempt++) {
      await p.getByLabel('导入文件夹', { exact: true }).setInputFiles(dir)
      await expect(p.getByRole('dialog')).toContainText('核对文件夹材料')
      await expect(p.getByLabel('分类 result.txt')).toHaveValue('Offer')
      if (!attempt) expect(await (await p.request.get('/api/v1/documents')).json()).toEqual([])
      await click(p, '确认导入 5 份')
      await expect(p.getByRole('dialog')).toHaveCount(0)
      await expect(p.locator('.app-entry')).toHaveCount(5)
    }
    expect(await (await p.request.get('/api/v1/essays')).json()).toEqual([])
    expect(await (await p.request.get('/api/v1/offers')).json()).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// A small, two-page image-only PDF with no text layer or external references.
function imagePdf() {
  const ops = 'q 40 0 0 40 24 24 cm /Im Do Q'
  const pages =
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /XObject << /Im 6 0 R >> >> /Contents 5 0 R >>'
  const items = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    pages,
    pages,
    '<< /Length ' + ops.length + ' >>\nstream\n' + ops + '\nendstream',
    '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 3 >>\nstream\nsss\nendstream',
  ]
  let text = '%PDF-1.4\n'
  const offsets: string[] = []
  items.forEach((entry, i) => {
    offsets.push(String(text.length).padStart(10, '0') + ' 00000 n \n')
    text += i + 1 + ' 0 obj\n' + entry + '\nendobj\n'
  })
  const start = text.length
  text +=
    'xref\n0 7\n0000000000 65535 f \n' +
    offsets.join('') +
    'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF\n'
  return Buffer.from(text)
}

test('图片型 PDF 录取信可在本机逐页显示，拒信不进入 Offer 中心', async ({ page: p, baseURL }) => {
  await enter(p, baseURL)
  await click(p, '直接填写档案')
  await click(p, '确认并开始选校')
  await nav(p, '材料库')
  await p.getByLabel('导入材料', { exact: true }).setInputFiles([
    { name: 'offer-letter.pdf', mimeType: 'application/pdf', buffer: imagePdf() },
    {
      name: 'offer-result.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('We regret to inform you that we are unable to offer a place.'),
    },
  ])
  await expect(p.locator('.app-entry')).toHaveCount(2)
  await nav(p, 'Offer 中心')
  await expect(p.locator('.filing-offers article')).toHaveCount(1)
  await click(p, '本机预览')
  await expect(p.locator('canvas[aria-label="PDF 第 1 页"]')).toBeVisible()
  await click(p, '下一页')
  await expect(p.locator('canvas[aria-label="PDF 第 2 页"]')).toBeVisible()
  expect(await (await p.request.get('/api/v1/offers')).json()).toEqual([])
})
