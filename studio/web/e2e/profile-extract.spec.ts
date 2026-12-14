import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { strToU8, zipSync } from 'fflate'
import { extractFields } from '../src/onboarding/extraction'

test.use({ trace: 'off', video: 'off', screenshot: 'off' })
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

function backgroundForm(email: string) {
  function paragraph(text: string) {
    return '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>'
  }
  function table(rows: string[][]) {
    const cells = (row: string[]) =>
      row
        .map((value) => {
          const span = value === 'Itemized Score' ? '<w:tcPr><w:gridSpan w:val="2"/></w:tcPr>' : ''
          return '<w:tc>' + span + value.split('\n').map(paragraph).join('') + '</w:tc>'
        })
        .join('')
    return '<w:tbl>' + rows.map((row) => '<w:tr>' + cells(row) + '</w:tr>').join('') + '</w:tbl>'
  }
  const body = [
    table([
      ['姓名', 'Sample', '性别', '略'],
      ['联系邮箱', email, '护照', 'PRIVATE-MARKER'],
    ]),
    paragraph('家庭成员信息'),
    table([['姓名', 'PRIVATE-PARENT', '邮箱', 'parent@example.com']]),
    table([
      ['学校名称', '学位', '专业', '入学时间', '毕业时间'],
      ['Sample High School', '高中', '', '2019', '2022'],
      ['Sample University', '学士', '物理学', '2022.09', '2026.06'],
    ]),
    table([
      ['', 'GPA（3.**/4.0或 **/100）', 'Ranking（**% or */**）', '提供成绩单时间'],
      ['本科', '3.52', '12名（前百分之20）', '8.31'],
    ]),
    ...['光学实验', '声学实验'].map((name) =>
      table([
        ['项目名称', name],
        ['项目时间（请填起止时间）', '2025.03'],
        ['项目内容（概述）', '建立模型\n分析数据'],
      ]),
    ),
    table([
      ['竞赛名称', '竞赛甲', '竞赛乙'],
      ['所获奖励', '一等奖', '二等奖'],
      ['竞赛时间', '2024.11', '2023.09'],
    ]),
    table([
      ['会用的语言软件包等', '熟练程度', '如何掌握'],
      ['Python', '熟练', '课程'],
      ['R', '了解', '自学'],
    ]),
    ...['实验室甲', '实验室乙'].map((name) =>
      table([
        ['工作单位', name, '职位', '助理', '全职/兼职/实习', '实习'],
        ['开始时间', '2025.01', '结束时间', '2025.03', '工作地点', '上海'],
      ]),
    ),
    paragraph('推荐人'),
    table([['姓名', 'PRIVATE-REFEREE', '邮箱', 'referee@example.com']]),
    table([['姓名', 'PRIVATE-OTHER', '邮箱', 'other@example.com']]),
    table([
      ['Test', 'Time Taken', 'Registration Number', 'Place Taken', 'Itemized Score'],
      ['IELTS', '2025.8', '6', 'PRIVATE-PLACE', 'Reading', '6'],
      ['', '', '', '', 'Speaking', '5.5'],
      ['', '', '', '', 'Listening', '6.5'],
      ['', '', '', '', 'writing', '6.5'],
      ['', '', '', '', 'Total Score', ''],
      ['TOEFL', '2026.9', '8', 'PRIVATE-PLACE', 'Reading', '7.5'],
    ]),
    table([
      ['奖项名称', '获奖情况（级别）', '获奖时间'],
      ['奖学金', '校级', '2025'],
    ]),
  ].join('')
  return Buffer.from(
    zipSync({
      'word/document.xml': strToU8(
        '<w:document xmlns:w="urn:word"><w:body>' + body + '</w:body></w:document>',
      ),
    }),
  )
}

test('表格识别在本机读取多段经历、单次雅思及证据，排除家庭、推荐人和证件信息', async ({
  page,
  baseURL,
}) => {
  const invite = process.env.INVITE_CODE
  if (!invite || !baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname))
    throw Error('Use an isolated loopback fixture')
  const origin = new URL(baseURL).origin
  await page.route(/^https?:\/\//, (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  const payloads: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api/'))
      payloads.push(r.postData() || '')
  })
  await page.goto('/')
  const email = 'profile-' + randomUUID() + '@example.com'
  await click(page, '有邀请码？创建账号')
  await page.locator('[name="name"]').fill('Sample')
  await page.locator('[name="email"]').fill(email)
  await page.locator('[name="password"]').fill(randomUUID())
  await page.locator('[name="invite_code"]').fill(invite)
  await click(page, '创建账号')
  await click(page, '下一步')
  await page.getByLabel('选择申请材料', { exact: true }).setInputFiles({
    name: '背景调查表.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: backgroundForm(email),
  })
  await page.getByRole('button', { name: /识别 1 份文件/ }).click()
  await click(page, '编辑档案')
  await expect(page.getByLabel('雅思口语', { exact: true })).toHaveValue('5.5')
  await expect(page.getByLabel('雅思总分', { exact: true })).toHaveValue('')
  await expect(page.getByLabel('成绩满分', { exact: true })).toHaveValue('')
  await click(page, '确认并开始选校')
  await expect(page.locator('.program').first()).toBeVisible()
  const response = await page.request.get('/api/v1/profile')
  expect(response.ok()).toBeTruthy()
  const profile = await response.json()
  expect(profile).toMatchObject({
    name: 'Sample',
    email,
    university: 'Sample University',
    major: '物理学',
    degree: '学士',
    graduation_year: 2026,
    graduation_month: 6,
    rank: '12名(前百分之20)',
    gpa: 3.52,
    ielts_min: 5.5,
    ielts_reading: 6,
    ielts_writing: 6.5,
    ielts_speaking: 5.5,
    ielts_listening: 6.5,
    ielts_date: '2025-08',
  })
  expect(profile.ielts == null).toBe(true)
  expect(profile.gpa_scale == null).toBe(true)
  expect(profile.internships).toContain('实验室甲 · 助理 · 实习')
  expect(profile.internships).toContain('实验室乙')
  expect(profile.research).toContain('光学实验 · 2025.03 · 建立模型 分析数据')
  expect(profile.research).toContain('声学实验')
  expect(profile.awards).toContain('竞赛甲 · 一等奖 · 2024.11')
  expect(profile.awards).toContain('竞赛乙 · 二等奖 · 2023.09')
  expect(profile.awards).toContain('奖学金 · 校级 · 2025')
  expect(profile.skills).toContain('Python · 熟练')
  expect(profile.sources.ielts_speaking).toMatchObject({
    file: '背景调查表.docx',
    excerpt: expect.stringContaining('口语 5.5'),
  })
  expect(payloads.join(' ') + JSON.stringify(profile)).not.toMatch(
    /PRIVATE-|(?:parent|referee|other)@example.com/,
  )
})

test('英文简历按章节提取，屏蔽推荐人和敏感行', () => {
  const rows = extractFields(
    [
      'EDUCATION',
      'Sample University, Hong Kong',
      'Bachelor of Science in Physics',
      'Expected Graduation: Jun 2026',
      'Cumulative GPA: 3.52 / 4.0',
      'Class Rank: 8/55',
      'WORK EXPERIENCE',
      'Laboratory A',
      'Data modelling',
      'Laboratory B',
      'Phone: 12345678',
      'ACADEMIC PROJECTS',
      'Lens modelling',
      'HONORS & AWARDS',
      'Academic prize',
      'TECHNICAL SKILLS',
      'Python, R',
      'IELTS 7.0 (L 7.5, R 7.0, W 6.5, S 7.0)',
      'REFERENCES',
      'Name: Private Reference',
      'Email: private@example.com',
      'GPA: 2.3',
    ].join('\n'),
    'Resume.txt',
  )
  const values = Object.fromEntries(rows.map((row) => [row.key, row.value]))
  expect(values).toMatchObject({
    major: 'Physics',
    university: 'Sample University',
    degree: 'Bachelor of Science',
    graduation_year: '2026',
    graduation_month: '6',
    gpa: '3.52',
    gpa_scale: '4',
    rank: '8/55',
    internships: 'Laboratory A\nData modelling\nLaboratory B',
    research: 'Lens modelling',
    awards: 'Academic prize',
    skills: 'Python, R',
    ielts: '7',
    ielts_min: '6.5',
    ielts_listening: '7.5',
    ielts_speaking: '7',
  })
  expect(JSON.stringify(rows)).not.toMatch(/12345678|private|2\.3/i)
})

test('不拼接多场雅思，不把目标或编号当成成绩', () => {
  for (const sample of [
    'IELTS 6.5 L 7.0\nIELTS 6.5 S 6.0',
    'IELTS 7\nIELTS 6.5',
    '雅思要求 7.5',
    'IELTS Registration Number: 6',
  ]) {
    expect(extractFields(sample, '考试.txt')).toEqual([])
  }
  const suggestions = extractFields(
    'IELTS 2025.6 Reading 8\nIELTS 2025.10.15 Speaking 6.5',
    '成绩单.txt',
  )
  expect(Object.fromEntries(suggestions.map((row) => [row.key, row.value]))).toEqual({
    ielts_date: '2025-10-15',
    ielts_speaking: '6.5',
  })
})

test('平铺文本、CSV 与考试成绩列只读取明确字段', () => {
  const fields = (sample: string, file: string) =>
    Object.fromEntries(extractFields(sample, file).map(({ key, value }) => [key, value]))
  expect(
    fields(
      '姓名：小李 | 电话：10000 | 邮箱：student@example.com\n家庭信息\n姓名：家长\n电子邮箱：parent@example.com',
      '档案.txt',
    ),
  ).toEqual({ name: '小李', email: 'student@example.com' })
  expect(fields('姓名,手机号码,专业,GPA\n小李,REDACTED_PHONE,物理学,3.6/4', '档案.csv')).toEqual({
    name: '小李',
    major: '物理学',
    gpa: '3.6',
    gpa_scale: '4',
  })
  expect(fields('姓名,专业\n小李,物理学\n小王,经济学', '档案.csv')).toEqual({})
  expect(
    fields(
      'Listening\n6.5\nReading\n7\nWriting\n6.5\nSpeaking\n6\nOverall Band Score\n6.5',
      'IELTS.pdf',
    ),
  ).toEqual({
    ielts_listening: '6.5',
    ielts_reading: '7',
    ielts_writing: '6.5',
    ielts_speaking: '6',
    ielts: '6.5',
    ielts_min: '6',
  })
})

test('学科项目、建模和领导力按简历标题分隔，短期访学不覆盖主校毕业时间', () => {
  const rows = extractFields(
    [
      'Education',
      'Some City-City Central University (SCCU)',
      '09/2023-06/2027',
      'BSc in Mathematics',
      'GPA: 3.65/4.0',
      'University of Somewhere, City (USC)',
      '07/2025-08/2025',
      'Summer Session, GPA: 3.9/4.0',
      'GPA: 3.9/4.0',
      'Awards',
      'First Prize',
      'FinTech & AI Projects',
      'Risk modelling',
      'Mathematical Modelling',
      'Demand analysis',
      'Internships',
      'Research assistant',
      'Leadership',
      'Student society',
      'Skills',
      'Python, R',
    ].join('\n'),
    'CV.pdf',
  )
  const values = Object.fromEntries(rows.map((row) => [row.key, row.value]))
  expect(values).toMatchObject({
    university: 'Some City-City Central University',
    graduation_month: '6',
    graduation_year: '2027',
    gpa: '3.65',
    awards: 'First Prize',
    research: 'Risk modelling\nDemand analysis',
    internships: 'Research assistant',
    skills: 'Python, R',
  })
  expect(JSON.stringify(rows)).not.toMatch(/Student society|University of Somewhere|3\.9/)
  expect(rows.find((r) => r.key === 'graduation_year')?.source.excerpt).toBe('09/2023-06/2027')
  const ambiguous = extractFields(
    'Education\nExample University\n09/2021-06/2025\nOther University\n09/2023-06/2027',
    'CV.txt',
  )
  expect(ambiguous.some((row) => row.key.startsWith('graduation_'))).toBe(false)
})
