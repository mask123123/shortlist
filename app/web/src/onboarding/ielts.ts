// Only combine subscores from one result, never the best of several attempts.
const bands = [
  ['ielts_listening', '听力', 'listening', 'L'],
  ['ielts_reading', '阅读', 'reading', 'R'],
  ['ielts_writing', '写作', 'writing', 'W'],
  ['ielts_speaking', '口语', 'speaking', 'S'],
] as const
type Band = (typeof bands)[number][0]
type Result = Band | 'ielts' | 'ielts_min'
type Propose = (key: Result | 'ielts_date', raw: string, source: string) => void
export type Attempt = { date?: string; scores: Partial<Record<Result, string>>; conflict?: boolean }
const score = '([0-9](?:\\.[05])?)(?![.\\d])'
const scoreOnly = new RegExp('^' + score + '$')
const labelPatterns = bands.map(([key, cn, en, letter]) => ({
  key,
  pattern: new RegExp(
    '(?:' +
      cn +
      '|\\b(?:' +
      en +
      '|' +
      letter +
      ')(?=\\b|[0-9]))\\s*(?:成绩|分数|score|band)?\\s*[:=]?\\s*' +
      score,
    'i',
  ),
}))
const headerPattern =
  /(?:听力|阅读|写作|口语|总分|\b(?:listening|reading|writing|speaking|overall(?: band score)?|[LRWS])\b)/gi
function keyOf(title: string): Result | undefined {
  const label = title.replace(/\s+/g, '').toLowerCase()
  if (/^(?:总分|totalscore|total|overall(?:band)?(?:score)?)$/.test(label)) return 'ielts'
  return bands.find(
    ([, cn, en, letter]) => label === cn || label === en || label === letter.toLowerCase(),
  )?.[0]
}
function parseDate(value: string) {
  const date = value.match(/(?:^|\D)(20\d\d)[./年-](\d{1,2})(?:[./月-](\d{1,2}))?(?!\d)/)
  if (!date) return
  const [, year, month, day] = date
  const real = new Date(Date.UTC(+year, +month - 1, Number(day || 1)))
  if (real.getUTCMonth() !== +month - 1 || real.getUTCDate() !== Number(day || 1)) return
  return real.toISOString().slice(0, day ? 10 : 7)
}
function record(exam: Attempt, key: Result | undefined, v: string) {
  if (!key || !scoreOnly.test(v) || +v > 9) return
  const value = String(+v)
  if (exam.scores[key] && exam.scores[key] !== value) exam.conflict = true
  exam.scores[key] = value
}

// In the merged header the last column spans the test item and its value.
// Never take an overall band from another numeric cell (e.g. registration).
export function readTestTable(rows: string[][]) {
  const attempts: Attempt[] = []
  const time = rows[0].findIndex((c) => /time taken|考试时间/i.test(c))
  let exam: Attempt | undefined
  for (const row of rows.slice(1)) {
    if (/ielts|雅思/i.test(row[0])) {
      exam = { scores: {}, date: parseDate(row[time] || '') }
      attempts.push(exam)
    } else if (row[0] && !keyOf(row[0])) exam = undefined
    if (exam) record(exam, keyOf(row.at(-2) || ''), row.at(-1) || '')
  }
  return attempts
}

export function readIELTS(rows: string[], file: string, add: Propose, tables: Attempt[]) {
  const attempts = tables.filter((a) => Object.keys(a.scores).length > 0)
  if (!attempts.length) {
    const markerPattern = /ielts|雅思|overall band score|最低单项|最低小分|单项最低|lowest band/i
    if (!markerPattern.test(file + ' ' + rows.join(' '))) return
    let exam: Attempt = { scores: {} }
    let until = /ielts|雅思/i.test(file) ? rows.length : -1
    for (let i = 0; i < rows.length; i++) {
      const line = rows[i]
      const marker = markerPattern.test(line)
      if (marker) until = i + 8
      if (/(?:托福|TOEFL|GRE|GMAT|多邻国|Duolingo)/i.test(line) && !marker) until = -1
      if (i > until || /(?:要求|目标|预计|target|minimum|require)/i.test(line)) continue
      const date =
        marker || /test date|date of test|考试日期|考试时间/i.test(line) ? parseDate(line) : undefined
      const total = line.match(
        /(?:雅思|IELTS(?: Academic)?|overall)\s*(?:成绩|总分|overall|band)?\s*(?:score)?\s*[:=]?\s*([0-9](?:\.[05])?)(?![.\d])/i,
      )
      if ((date && exam.date && exam.date !== date) || (total && exam.scores.ielts)) {
        if (Object.keys(exam.scores).length) attempts.push(exam)
        exam = { scores: {} }
      }
      if (date) exam.date = date
      if (total) record(exam, 'ielts', total[1])
      const min = line.match(
        /(?:雅思最低单项|最低单项|单项最低|最低小分|lowest band|ielts min)\s*[:=]?\s*([0-9](?:\.[05])?)(?![.\d])/i,
      )
      if (min) record(exam, 'ielts_min', min[1])
      for (const { key, pattern } of labelPatterns) {
        const match = line.match(pattern)
        if (match) record(exam, key, match[1])
      }
      // Text extracted from a PDF may split a printed label and its value.
      const next = rows[i + 1] || ''
      const single = keyOf(line.replace(/^\s*(?:雅思|IELTS)\s*|[:\s]+$/gi, ''))
      if (single && scoreOnly.test(next)) record(exam, single, next)
      // A horizontal score table (or plain text extracted from a PDF).
      const headers = line.match(headerPattern)
      if (!headers || headers.length < 4 || headers.length > 5) continue
      const values = (rows[i + 1] || '').trim().split(/[\s|,/]+/)
      if (values.length !== headers.length || values.some((v) => !scoreOnly.test(v))) continue
      headers.forEach((header, j) => record(exam, keyOf(header), values[j]))
    }
    if (Object.keys(exam.scores).length) attempts.push(exam)
  }
  if (!attempts.length) return
  if (attempts.length > 1) {
    if (
      attempts.some((a) => !a.date) ||
      new Set(attempts.map((a) => a.date!.slice(0, 7))).size !== attempts.length
    )
      return
    attempts.sort((a, b) => b.date!.localeCompare(a.date!))
  }
  const { date, scores, conflict } = attempts[0]
  if (conflict) return
  const details = bands.map(([key]) => scores[key])
  if (details.every(Boolean)) {
    const min = Math.min(...details.map(Number))
    if (scores.ielts_min && +scores.ielts_min !== min) return
    scores.ielts_min = String(min)
  }
  if (scores.ielts && scores.ielts_min && +scores.ielts < +scores.ielts_min) return
  if (date) add('ielts_date', date, '雅思 · ' + date)
  const evidence = [
    'IELTS',
    date,
    scores.ielts && '总分 ' + scores.ielts,
    ...bands.map(([key, cn]) => scores[key] && cn + ' ' + scores[key]),
    scores.ielts_min && '最低单项 ' + scores.ielts_min,
  ]
    .filter(Boolean)
    .join(' · ')
  for (const [key, value] of Object.entries(scores)) add(key as Result, value, evidence)
}
