import type { WordTable } from '../localText'
import type { Field } from './extraction'
import { privateValue, thirdParty } from './profileRows'
import { readTestTable, type Attempt } from './ielts'

type Add = (key: Field, value: string, evidence: string) => void
const label = (s: string) =>
  s
    .replace(/\(.*$/, '')
    .replace(/[\s:*、]/g, '')
    .replace(/^[一二三四五六七八九十\d]+[.、]/, '')
    .toLowerCase()
const details = (cells: string[]) =>
  cells
    .map((v) => v.trim())
    .filter((v) => v && !/^(?:无|暂无|未填|待定|unknown|n\/a|none|[-—]+)$/i.test(v))
export function readProfileTables(tables: WordTable[], add: Add) {
  const attempts: Attempt[] = []
  const generic: string[] = []
  for (const [tableIndex, table] of tables.entries()) {
    const rows = table.rows.map((row) => row.map((value) => value.normalize('NFKC').trim()))
    if (!rows.length) continue
    // A named family or referee grid can reuse every label of the applicant's table.
    if (
      thirdParty.test(table.heading) ||
      rows.slice(0, 2).some((row) => row.some((cell) => thirdParty.test(cell)))
    )
      continue
    const columns = rows[0].map(label)
    const column = (name: RegExp) => columns.findIndex((h) => name.test(h))
    const has = (name: RegExp) => column(name) !== -1
    const rowFor = (name: RegExp) => rows.find((row) => name.test(label(row[0] || '')))
    const entry = (name: RegExp) => rowFor(name)?.[1] || ''
    if (has(/^(?:test|考试(?:类别|类型)?)$/) && has(/^(?:timetaken|itemizedscore|考试时间|单项成绩)$/)) {
      attempts.push(...readTestTable(rows))
      continue
    }
    if (
      has(/^(?:学校名称|院校名称|学校|就读院校|university|school)$/) &&
      has(/^(?:学位|学历|degree)$/)
    ) {
      const degree = column(/^(?:学位|学历|degree)$/)
      // Prefer the undergraduate row over high school, summer and exchange programs.
      const row = rows
        .slice(1)
        .find((r) => /(?:学士|本科|bachelor|undergraduate|^B\.?[A-Z])/i.test(r[degree] || ''))
      if (row) {
        for (const [key, i] of [
          ['university', column(/^(?:学校名称|院校名称|学校|就读院校|university|school)$/)],
          ['degree', degree],
          ['major', column(/^(?:专业|专业名称|主修专业|major)$/)],
        ] as const) {
          if (row[i]) add(key, row[i], columns[i] + ' · ' + row[i])
        }
        const end = row[column(/毕业(?:时间|日期)|graduation/)]?.match(
          /^(20\d\d)(?:[.年/ -]+(\d{1,2}))?/,
        )
        if (end) {
          add('graduation_year', end[1], '毕业时间 · ' + end[0])
          if (end[2]) add('graduation_month', end[2], '毕业时间 · ' + end[0])
        }
      }
      continue
    }
    if (has(/^(?:c?gpa|均分|平均成绩|平均绩点)$/) && has(/^(?:排名|专业排名|ranking|rank)$/)) {
      const row =
        rows.slice(1).find((r) => /(?:本科|学士|undergraduate|bachelor)/i.test(r[0])) ||
        (rows.length === 2 ? rows[1] : undefined)
      if (row) {
        const gpa = row[column(/^(?:c?gpa|均分|平均成绩|平均绩点)$/)]
        const rank = row[column(/^(?:排名|专业排名|ranking|rank)$/)]
        // Sample denominators and instruction text in the header are not grades.
        if (gpa) add('gpa', gpa, 'GPA · ' + gpa)
        if (rank) add('rank', rank, '排名 · ' + rank)
      }
      continue
    }
    if (has(/^(?:竞赛名称|比赛名称)$/) && rowFor(/^(?:所获奖励|获奖情况|竞赛时间|比赛时间)$/)) {
      const labels = /^(?:竞赛名称|比赛名称|所获奖励|获奖情况|竞赛时间|比赛时间)$/
      for (let i = 1; i < columns.length; i++) {
        if (!rows[0][i]) continue
        const item = details(rows.filter((r) => labels.test(label(r[0]))).map((r) => r[i] || '')).join(
          ' · ',
        )
        if (item) add('awards', item, item)
      }
      continue
    }
    if (has(/^(?:奖项名称|获奖名称|奖励名称)$/) && has(/获奖时间|获奖情况|获奖日期/)) {
      for (const row of rows.slice(1)) {
        const item = details(
          row.filter((_, i) =>
            /(?:奖项名称|获奖名称|奖励名称|获奖时间|获奖情况|获奖日期|获奖等级)/.test(columns[i]),
          ),
        ).join(' · ')
        if (item) add('awards', item, item)
      }
      continue
    }
    if (has(/(?:语言.{0,6}软件|编程语言|软件名称|掌握的软件|技能名称)/) && has(/熟练程度|掌握程度/)) {
      const skill = column(/(?:语言.{0,6}软件|编程语言|软件名称|掌握的软件|技能名称)/)
      for (const row of rows.slice(1)) {
        if (!row[skill]) continue
        const item = details([row[skill], row[column(/熟练程度|掌握程度/)] || '']).join(' · ')
        if (item) add('skills', item, item)
      }
      continue
    }
    if (has(/^(?:工作单位|实习单位|公司名称)$/) && has(/职位|职务|岗位/)) {
      if (tables.length > 3 && !has(/实习|兼职|全职/) && !rowFor(/^(?:开始时间|实习时间|工作时间)$/))
        continue
      const values: string[] = []
      for (const row of rows) {
        for (let i = 0; i < row.length - 1; i++) {
          if (
            /^(?:工作单位|实习单位|公司名称|职位|职务|岗位|全职\/兼职\/实习|开始时间|结束时间|工作地点)$/.test(
              label(row[i]),
            )
          ) {
            const v = row[i + 1]
            if (v && !privateValue(v, 'internships')) values.push(v)
            i++
          }
        }
      }
      const item = details(values).join(' · ')
      if (item) add('internships', item, item)
      continue
    }
    if (rowFor(/^(?:项目名称|科研项目名称)$/) && rowFor(/^(?:项目目的|项目时间|项目内容|研究内容)$/)) {
      const parts = [
        entry(/^(?:项目名称|科研项目名称)$/),
        entry(/^项目时间$/),
        entry(/^(?:担任角色|承担角色|项目角色|担任职务)$/),
        entry(/^(?:项目内容|研究内容)$/) || entry(/^项目目的$/),
      ]
      const item = details(parts)
        .filter((v) => !privateValue(v, 'research'))
        .join(' · ')
      if (item) add('research', item, item)
      continue
    }
    // Generic text extraction is restricted to recognised pairs. Never flatten
    // unknown tables such as financial details or lists of other students.
    if (tableIndex > 0 && tables.length > 3) continue
    if (
      rows.filter((row) => row.some((cell) => /^(?:姓名|学生姓名|name)$/i.test(label(cell)))).length > 1
    )
      continue
    for (const row of rows) {
      if (row.some((cell) => thirdParty.test(cell))) break
      for (let i = 0; i < row.length - 1; i++) {
        const title = label(row[i])
        if (
          !row[i + 1] ||
          !/^(?:姓名|中文姓名|学生姓名|姓名拼音|name|电子邮箱|邮箱|联系邮箱|e-?mail|本科院校|学校名称|大学|就读院校|院校|学校|本科专业|专业|当前专业|主修专业|major|学位|学历|专业排名|排名|rank|ranking|毕业时间|毕业日期|毕业年份|毕业月份|大学平均成绩|均分|平均绩点|绩点|gpa|cgpa|雅思(?:听力|阅读|写作|口语|总分|最低单项|成绩)?|ielts|托福|toefl|gre|gmat|实习经历|项目经历|科研经历|获奖情况|技能)$/i.test(
            title,
          )
        )
          continue
        generic.push(title + ':' + row[i + 1])
        i++
      }
      for (const cell of row) if (/^[^:]{1,25}:\s*.+/.test(cell)) generic.push(cell)
    }
  }
  return { generic, attempts }
}
