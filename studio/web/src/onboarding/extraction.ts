import { gradeOptions, readHonours } from '../academics'
import { readIELTS } from './ielts'
import { readProfileTables } from './profileTables'
import { privateValue, profileRows } from './profileRows'
import type { WordContent } from '../localText'
// Conservative local extraction. Proposals are never persisted before review.
export const fieldTitles = {
  name: '姓名',
  email: '联系邮箱',
  university: '就读院校',
  major: '当前专业',
  degree: '当前学位',
  graduation_year: '毕业年份',
  graduation_month: '毕业月份',
  gpa: '平均成绩',
  gpa_scale: '成绩满分',
  rank: '专业排名',
  ielts: '雅思总分',
  ielts_min: '雅思最低单项',
  ielts_listening: '雅思听力',
  ielts_reading: '雅思阅读',
  ielts_writing: '雅思写作',
  ielts_speaking: '雅思口语',
  ielts_date: '雅思考试日期',
  toefl: '托福',
  gre: 'GRE 总分',
  gre_writing: 'GRE 写作',
  academic_grade: '平均字母等级',
  honours: '学位荣誉等级',
  gmat: 'GMAT',
  work_months: '全职工作月数',
  internships: '实习与工作',
  research: '科研与项目',
  awards: '竞赛与获奖',
  skills: '技能与工具',
  notes: '补充说明',
  budget: '学费预算',
}
export type Field = keyof typeof fieldTitles
export type Source = { file: string; excerpt: string }
export type Suggestion = { key: Field; value: string; source: Source }
export type Values = Partial<Record<Field, string>>

const aliases: Partial<Record<Field, RegExp>> = {
  name: /^(?:姓名|中文姓名|学生姓名|英文名(?:字)?|name|full name|student name)$/i,
  email: /^(?:e-?mail(?: address)?|联系邮箱|电子邮箱|邮箱|联系邮件)$/i,
  university:
    /^(?:本科院校|学校名称|学校|院校(?:名称)?|就读院校|就读学校|毕业院校|大学|university|school|institution|college)$/i,
  major:
    /^(?:本科专业|当前专业|主修(?:专业)?|专业(?:名称)?|major|program(?:me)?(?: of study)?|field of study)$/i,
  degree: /^(?:当前学位|目前学历|学历|学位|degree(?: title)?)$/i,
  graduation_year: /^(?:毕业年份?|graduation year)$/i,
  graduation_month: /^(?:毕业月份?|graduation month)$/i,
  rank: /^(?:专业排名|排名|class rank|rank(?:ing)?)$/i,
  gpa: /^(?:cgpa|gpa|平均成绩|加权均分|平均分|均分|平均绩点|绩点)$/i,
  gpa_scale: /^(?:gpa scale|成绩满分|满分)$/i,
  ielts_date: /^(?:雅思考试日期|雅思日期|ielts (?:test )?date)$/i,
  ielts: /^(?:ielts|雅思(?:成绩|总分)?|overall band score)$/i,
  ielts_min: /^(?:雅思最低单项|最低单项|ielts min)$/i,
  ielts_listening: /^(?:雅思听力|ielts listening)$/i,
  ielts_reading: /^(?:雅思阅读|ielts reading)$/i,
  ielts_writing: /^(?:雅思写作|ielts writing)$/i,
  ielts_speaking: /^(?:雅思口语|ielts speaking)$/i,
  toefl: /^(?:托福(?:成绩|总分)?|toefl)$/i,
  gre: /^gre *(?:总分|total)?$/i,
  gre_writing: /^gre *(?:写作|分析性写作|analytical writing|awa)$/i,
  academic_grade: /^(?:平均字母等级|平均等级|平均成绩等级|average (?:letter )?grade)$/i,
  honours: /^(?:学位荣誉等级|荣誉等级|学位等级|degree classification|honours class)$/i,
  gmat: /^gmat(?:总分)?$/i,
  work_months: /^(?:全职工作月数|work months)$/i,
  internships: /^(?:工作经历|实习(?:经历|经验)?|实习与工作|实习单位|internships?|work experience)$/i,
  research: /^(?:科研(?:经历|项目)?|项目经历|科研与项目|research|projects?)$/i,
  skills: /^(?:技能|技能与工具|技术技能|专业技能|technical skills|skills)$/i,
  awards: /^(?:竞赛与获奖|获奖(?:情况|经历)?|奖项|awards?)$/i,
}
function labelKey(label: string) {
  const text = label
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/e mail/i, 'email')
  return (Object.keys(aliases) as Field[]).find((key) => aliases[key]!.test(text))
}

function csvLine(row: string) {
  const cells: string[] = []
  let cell = '',
    quoted = false
  for (let i = 0; i < row.length; i++) {
    if (row[i] === '"') {
      if (quoted && row[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (row[i] === ',' || row[i] === '\t')) {
      cells.push(cell.trim())
      cell = ''
    } else cell += row[i]
  }
  return [...cells, cell.trim()]
}

const limits: Partial<Record<Field, [number, number]>> = {
  gpa: [0, 100],
  gpa_scale: [1, 100],
  graduation_year: [1900, 2100],
  graduation_month: [1, 12],
  ielts: [0, 9],
  ielts_min: [0, 9],
  ielts_listening: [0, 9],
  ielts_reading: [0, 9],
  ielts_writing: [0, 9],
  ielts_speaking: [0, 9],
  gre: [260, 340],
  gre_writing: [0, 6],
  gmat: [200, 805],
  toefl: [0, 120],
  work_months: [0, 1200],
}
const numeric = '(\\d{1,3}(?:\\.\\d{1,3})?)'
const gradePattern = new RegExp(
  '(?:\\b(?:c?gpa|grade point average)\\b|平均绩点|绩点|加权均分|平均成绩|平均分|均分)\\s*[:：=]?\\s*' +
    numeric +
    '(?:\\s*(?:\\/|／|out of)\\s*' +
    numeric +
    ')?',
  'i',
)
const tests: [Field, RegExp][] = [
  ['toefl', /(?:托福|TOEFL(?: iBT)?)\s*(?:成绩|总分|score)?\s*[:：=]?\s*(\d{1,3}(?:\.[05])?)(?![.\d])/i],
  ['gre', /\bGRE\b\s*(?:总分|score)?\s*[:：=]?\s*(\d{3})\b/i],
  ['gmat', /\bGMAT\b\s*(?:总分|score)?\s*[:：=]?\s*(\d{3})\b/i],
]
export function extractFields(
  input: string,
  file: string,
  kind?: string,
  word?: WordContent,
): Suggestion[] {
  const suggestions: Suggestion[] = []
  const experiences: Partial<Record<Field, string[]>> = {}
  const add = (key: Field, raw: string, line: string) => {
    if (privateValue(raw, key)) return
    let value = raw
      .trim()
      .replace(/^["']|["']$/g, '')
      .trim()
    if (!value || /^(?:无|暂无|未填|unknown|n\/a|none|[-—]+)$/i.test(value)) return
    if (key === 'skills' || key === 'internships' || key === 'research' || key === 'awards') {
      const list = (experiences[key] ??= [])
      if (
        value.length <= 2000 &&
        list.length < 80 &&
        !list.includes(value) &&
        list.join('\n').length + value.length < 16000
      )
        list.push(value)
      return
    }
    if (value.length > 240) return
    if (key === 'rank') {
      if (
        !/^(?:(?:第|top\s*)?\d+(?:\.\d+)?(?:名|位|%|\s*\/\s*\d+)?(?:\s*\((?:前|top\s*)?(?:百分之)?\d+(?:\.\d+)?%?\))?|(?:前|百分之)\d+(?:\.\d+)?%?)$/i.test(
          value,
        )
      )
        return
      value = value.replace(/\s*\/\s*/g, '/')
    }
    if (key === 'ielts_date' && !/^20\d\d-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?$/.test(value))
      return
    if (key === 'gpa') {
      const parts = value.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/)
      if (parts) {
        value = parts[1]
        add('gpa_scale', parts[2], line)
      }
    }
    if (key === 'academic_grade') {
      value = value.toUpperCase()
      if (!Object.hasOwn(gradeOptions, value)) return
    }
    if (key === 'honours') {
      const honours = readHonours(value)
      if (!honours) return
      value = honours
    }
    if (
      (key === 'gre_writing' || (key.startsWith('ielts') && key !== 'ielts_date')) &&
      !Number.isInteger(Number(value) * 2)
    )
      return
    const range = limits[key]
    if (range) {
      if (!/^\d{1,4}(?:\.\d{1,3})?$/.test(value) || +value < range[0] || +value > range[1]) return
      value = String(+value)
    }
    if (key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return
    if (key === 'name' && (value.length > 60 || /[0-9@,;，；:：]/.test(value))) return
    const existing = suggestions.filter((s) => s.key === key)
    if (existing.length === 3 || existing.some((s) => s.value === value)) return
    suggestions.push({ key, value, source: { file, excerpt: line.slice(0, 140) } })
  }
  const cv =
    kind === 'CV' ||
    (kind !== '申请表格' && /(?:^|[^a-z])(?:cv|resume|résumé)(?:[^a-z]|$)|简历/i.test(file))
  const structured =
    word?.tables.length &&
    (!cv ||
      word.tables.some((t) =>
        t.rows[0].some((c) => /^(?:姓名|工作单位|项目名称|学校名称|Itemized Score)$/.test(c)),
      ))
      ? word
      : undefined
  const { generic, attempts } = readProfileTables(structured?.tables || [], add)
  const inputRows = (structured ? structured.paragraphs.join('\n') : input)
    .normalize('NFKC')
    .replaceAll('**', '')
    .split(/\n|\r/)
    .slice(0, 4000)
    .map((row) =>
      row
        .slice(0, 2000)
        .replace(/^[\s#>*•-]+/, '')
        .trim(),
    )
    .filter(Boolean)
  if (/\.csv$/i.test(file) && inputRows.length >= 2) {
    const labels = csvLine(inputRows[0])
    const values = csvLine(inputRows[1])
    if (labels.filter((s) => labelKey(s)).length >= 2) {
      // Never combine personal information across rows of a multi-person sheet.
      if (inputRows.length > 2) return []
      labels.forEach((label, i) => {
        const key = labelKey(label)
        if (key && values[i]) add(key, values[i], label + ' · ' + values[i])
      })
      inputRows.length = 0
    }
  }
  const lines = [...profileRows(inputRows, cv && !structured, add), ...generic]
  readIELTS(lines, file, add, attempts)
  for (const raw of lines.slice(0, 4000)) {
    const row = raw.slice(0, 800)
    for (const part of row.split(/[;|]/)) {
      const labeled = part.trim().match(/^([^:=,|\t]{1,28})\s*[:=,|\t]\s*(.+)$/)
      if (labeled) {
        const key = labelKey(labeled[1])
        const value = labeled[2].split('\t')[0]
        if (key && !key.startsWith('ielts')) add(key, value, labeled[1] + ' · ' + value)
      }
    }
    const grade = row.match(gradePattern)
    if (grade) {
      add('gpa', grade[1], grade[0])
      if (grade[2]) add('gpa_scale', grade[2], grade[0])
      else if (+grade[1] > 10 && +grade[1] <= 100) add('gpa_scale', '100', grade[0])
    }
    for (const [key, pattern] of tests) {
      const result = row.match(pattern)
      if (result) add(key, result[1], result[0])
    }
    const graduation =
      row.match(
        /(?:预计毕业(?:时间|日期)?|毕业(?:时间|日期)|expected graduation|graduation date)\s*[:=]?\s*(20\d\d)(?:[.年/\s-]+(\d{1,2}))?/i,
      ) || row.match(/(20\d\d)年\s*(\d{1,2})月\s*(?:预计)?毕业/)
    if (graduation) {
      add('graduation_year', graduation[1], graduation[0])
      if (graduation[2]) add('graduation_month', graduation[2], graduation[0])
    }
    const rank = row.match(
      /(?:专业排名|排名|class rank|academic rank|ranking|rank)\s*[:=]?\s*(\d+\s*\/\s*\d+|(?:top\s*)?\d+%)/i,
    )
    if (rank) add('rank', rank[1].replace(/\s*\/\s*/g, '/'), rank[0])
  }
  for (const [key, list] of Object.entries(experiences)) {
    if (list.length)
      suggestions.push({
        key: key as Field,
        value: list.join('\n'),
        source: { file, excerpt: list.join(' / ').slice(0, 140) },
      })
  }
  return suggestions
}
