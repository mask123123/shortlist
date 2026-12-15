import { localDate, Program } from './client'
import { isEnglish } from './i18n'
import { schoolInfo } from './schools'

export function copy(zh: string, en: string) {
  return isEnglish() ? en : zh
}

export const labels = {
  submitted: '已递交',
  interview: '收到面试',
  waitlist: '进入候补',
  offer: '收到录取',
  rejected: '收到拒信',
}
export type Stage = keyof typeof labels
export type Draft = {
  url: string
  slug: string
  kind: Stage | ''
  month: string
  selected: boolean
  excerpt: string
}
export const fileLimit = 256 * 1024
const link = /https?:\/\/[^\s，。、；！？【】<>"“”）)]+/gi

// Do not open or expand a link. The short share code may itself be identifying.
export function noteUrl(text: string): string {
  const links = text.match(link)
  if (links?.length !== 1) return ''
  const raw = links[0].split(/[?#]/, 1)[0]
  const note =
    /^https?:\/\/(?:www\.)?xiaohongshu\.com\/(?:explore|discovery\/item)\/([a-z0-9_-]{2,128})\/?$/i.exec(
      raw,
    )
  if (note) return 'https://www.xiaohongshu.com/explore/' + note[1]
  const short = /^https?:\/\/(?:www\.)?xhslink\.com\/((?:[a-z]\/)?[a-z0-9_-]{2,128})\/?$/i.exec(raw)
  return short ? 'https://xhslink.com/' + short[1] : ''
}

const patterns: Record<Stage, RegExp> = {
  submitted: /已递交|已提交|提交申请|递交申请|网申完成|submitted|applied/i,
  interview: /面试|面邀|面邀請|interview/i,
  waitlist: /候补|候補|等候名单|wait\s*list|\bwl\b/i,
  offer: /录取|錄取|offer|admitted|admission letter/i,
  rejected: /被拒|拒信|拒绝录取|未录取|拒錄|拒录|rejected|rejection|not admitted/i,
}

function guessKind(text: string) {
  if (
    /没|无|尚未|还未|未收|未获|求|许愿|蹲|等到|等(?:待|offer)|[?？]|\b(?:no|waiting|hoping|without)\b/i.test(
      text,
    )
  )
    return ''
  const cleaned = text.replace(/拒绝录取|未录取|not admitted/gi, '被拒')
  const hits = (Object.keys(patterns) as Stage[]).filter((key) => patterns[key].test(cleaned))
  return hits.length === 1 ? hits[0] : ''
}

function guessMonth(text: string) {
  const matches = text.matchAll(/(?:^|\D)(20\d\d)\s*[-./年]\s*(1[0-2]|0?[1-9])(?=\D|$)/g)
  const months = new Set(Array.from(matches, (m) => m[1] + '-' + m[2].padStart(2, '0')))
  return months.size === 1 ? [...months][0] : ''
}

export function validMonth(month: string) {
  return /^20\d\d-(0[1-9]|1[0-2])$/.test(month) && month >= '2024-01' && month <= localDate().slice(0, 7)
}

// A broad field (e.g. Data Science) can contain several unrelated programs.
// Only use the specific degree title or a recognized alias within one school.
const subjects: Record<string, string[]> = {
  'business analytics': ['商业分析', '商業分析', 'msba', 'ba'],
  'computer science': ['计算机科学', '計算機科學', 'mscs', 'cs'],
  'data science': ['数据科学', '數據科學', 'ds'],
  'artificial intelligence': ['人工智能', 'ai'],
  'big data technology': ['大数据技术', 'bdt'],
  finance: ['金融', '金融学', 'mfin'],
  'financial technology': ['金融科技', 'fintech'],
  'financial engineering': ['金融工程'],
  'financial mathematics': ['金融数学', 'mafm'],
  marketing: ['市场营销', '市场学'],
  economics: ['经济学'],
  management: ['管理学'],
  accounting: ['会计学', '会计'],
  accountancy: ['会计学', '会计'],
  'information systems management': ['信息系统管理', 'ism'],
}

function contains(text: string, raw: string) {
  const name = raw.normalize('NFKC').trim().toLowerCase()
  if (!name) return false
  if (name === '金融') return /(?<!量化|定量|绿色)金融(?!工程|科技|数学|服务|分析|技术)/.test(text)
  if (!/[a-z]/.test(name)) return text.includes(name)
  const escaped = name.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
  return new RegExp('(?:^|[^a-z0-9])' + escaped + '(?![a-z0-9])').test(text)
}

function guessProgram(text: string, programs: Program[]) {
  const exact = programs.filter((p) => text.includes(p.slug.toLowerCase()) && contains(text, p.slug))
  if (exact.length) return exact.length === 1 ? exact[0].slug : ''
  if (
    /港科广|港科廣|港中深|(?:港科大|港中文|港中大|香港科技大学|香港中文大学|hkust|cuhk)[\s(-]*(?:gz|sz|深|广|廣|guangzhou|shenzhen)/i.test(
      text,
    )
  )
    return ''
  const schools = [...new Set(programs.map((p) => p.school))].filter((name) => {
    const info = schoolInfo(name)
    const aliases = info ? [info.zh, info.en.replace(/^The /, ''), info.short, ...info.aliases] : [name]
    return aliases.some((alias) => contains(text, alias))
  })
  if (schools.length !== 1) return ''
  const matches = programs.filter((p) => {
    if (p.school !== schools[0]) return false
    const title = p.name
      .toLowerCase()
      .replace(/^(?:msc|ma|master)(?:\s+(?:in|of))?\s+/, '')
      .replace(/ \(.*$/, '')
    return [p.name, title, ...(subjects[title] || [])].some((name) => contains(text, name))
  })
  return matches.length === 1 ? matches[0].slug : ''
}

function entries(input: string): unknown[] {
  const raw = input.trim()
  if (/^(?:\{|\[\s*[{"\]])/.test(raw)) {
    let json
    try {
      json = JSON.parse(raw)
    } catch {
      throw Error(copy('无法读取 JSON，请检查格式。', 'Invalid JSON. Check the file format.'))
    }
    if (Array.isArray(json)) return json
    if (Array.isArray(json?.notes)) return json.notes
    if (typeof json?.url === 'string') return [json]
    throw Error(copy('JSON 需要提供笔记数组。', 'Provide an array of notes.'))
  }
  return raw.split(/\r?\n\s*\r?\n/).flatMap((block) => {
    if ((block.match(link)?.length || 0) < 2) return [block]
    const rows = []
    let pending = ''
    for (const line of block.split(/\r?\n/)) {
      pending += '\n' + line
      if (line.match(link)) {
        rows.push(pending)
        pending = ''
      }
    }
    if (pending.trim()) rows.push(pending)
    return rows
  })
}

export function parseNotes(input: string, programs: Program[], year: number) {
  if (new TextEncoder().encode(input).length > fileLimit)
    throw Error(copy('每次最多读取 256 KB。', 'Read up to 256 KB at a time.'))
  const rows = entries(input)
  if (rows.length > 50)
    throw Error(copy('每次最多核对 50 条，请分批导入。', 'Review up to 50 notes per batch.'))
  const drafts: Draft[] = []
  let invalid = 0,
    otherIntake = 0
  for (const row of rows) {
    const record: Record<string, unknown> =
      row && typeof row === 'object' ? (row as Record<string, unknown>) : { text: row }
    const content = [record.text, record.title, record.content, record.school, record.program]
      .filter((v) => typeof v === 'string')
      .join(' ')
    const url = noteUrl(typeof record.url === 'string' ? record.url : content)
    if (!url) {
      invalid++
      continue
    }
    const excerpt = content.replace(link, ' ').trim()
    const text = excerpt.normalize('NFKC').toLowerCase()
    const cycle = text.match(/(?:^|\D)((?:20)?\d\d)\s*(?:fall|spring|年?入学|年?秋季|年?春季)/)?.[1]
    const intake = record.intake ?? (cycle?.length === 2 ? '20' + cycle : cycle)
    if (intake != null && intake !== year && intake !== String(year)) {
      otherIntake++
      continue
    }
    const month = typeof record.month === 'string' ? record.month : guessMonth(text)
    const slug =
      typeof record.slug === 'string'
        ? programs.find((p) => p.slug === record.slug)?.slug || ''
        : guessProgram(text, programs)
    const kind =
      typeof record.kind === 'string' && Object.hasOwn(labels, record.kind)
        ? (record.kind as Stage)
        : guessKind(text)
    drafts.push({
      slug,
      kind,
      url,
      month: validMonth(month) ? month : '',
      selected: false,
      excerpt: excerpt.length > 300 ? excerpt.slice(0, 300) + '…' : excerpt,
    })
  }
  return { drafts, invalid, otherIntake }
}

export function fingerprint(row: Pick<Draft, 'url' | 'slug' | 'kind'>) {
  return [noteUrl(row.url), row.slug, row.kind].join('|')
}
