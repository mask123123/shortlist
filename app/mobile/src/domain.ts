import { dayText, translate, type Locale } from './i18n.ts'

export type User = { id: number; name: string; email: string }
type DateReview = {
  needs_review?: boolean
  review_reason?: string | null
}
export type Task = DateReview & {
  original_due_date?: string | null
  original_due_time?: string | null
  program_slug?: string | null
  id: number
  application_id: number | null
  title: string
  due_date: string | null
  due_time?: string | null
  done: boolean
}
export type Event = DateReview & {
  kind: 'application' | 'offer' | 'recommender' | 'task'
  id: number
  title: string
  application_id: number | null
  date: string
  time: string | null
  done: boolean
}
export type Application = DateReview & {
  school_name?: string | null
  program_name?: string | null
  original_deadline?: string | null
  id: number
  slug: string
  status: string
  deadline: string | null
  submission_status: string
  payment_status: string
  materials_status: string
  decision_status: string
  interview_status: string
  application_number: string
  tasks: Task[]
}
export type Offer = {
  id: number
  application_id: number
  status: string
  kind: string
  deadline: string | null
  currency: string
  deposit: number | null
  conditions: string
  notes: string
}
export type Recommender = {
  id: number
  application_id: number
  status: string
  name: string
  deadline: string | null
}
export type Program = {
  name_zh?: string
  school_zh?: string
  qs_rank?: number
  degree?: string
  domain?: string
  archived?: boolean
  slug: string
  name: string
  school: string
  country: string
  field: string
  url: string
  tuition_text?: string
  next_deadline: string | null
  favorite: boolean
  english_policy?: string
  status: string
  match: { checks: { status: string; field: string; message: string }[] }
}
export type Content = {
  programs: Program[]
  tasks: Task[]
  applications: Application[]
  offers: Offer[]
  events: Event[]
  recommenders: Recommender[]
}
export const stages: Record<string, string> = {
  draft: '草稿',
  preparing: '准备中',
  submitted: '已提交',
  interview: '面试中',
  offer: '已录取',
  rejected: '未录取',
  withdrawn: '已撤回',
}
export const results: Record<string, string> = {
  review: '接受情况待核实',
  pending: '待决定',
  accepted: '已接受',
  declined: '已放弃',
  expired: '已过期',
}
const offerKinds: Record<string, string> = {
  conditional: '有条件录取',
  unconditional: '无条件录取',
  verbal: '口头录取 · 待正式信',
  formal: '正式录取 · 条件待核实',
}
export function offerLabel(offer: Offer, locale: Locale = 'zh-CN') {
  return (
    translate(locale, results[offer.status] || results.review) +
    ' · ' +
    translate(locale, offerKinds[offer.kind] || '录取类型待核实')
  )
}
export function offerDeadline(offer: Offer, locale: Locale = 'zh-CN') {
  if (offer.status === 'review' || offer.kind === 'verbal')
    return offer.deadline
      ? translate(locale, '待核实 · 原记录') + ' ' + dayText(locale, offer.deadline)
      : translate(locale, '待核实')
  return offer.deadline ? dayText(locale, offer.deadline) : translate(locale, '待核实')
}
export const eventTypes: Record<Event['kind'], string> = {
  application: '申请截止',
  offer: '录取回复截止',
  task: '待办',
  recommender: '推荐信',
}
export const names: Record<string, [string, string]> = {
  'Hong Kong Baptist University': ['浸大', 'HKBU'],
  'City University of Hong Kong': ['香港城市大学', 'CityU'],
  'The Chinese University of Hong Kong': ['香港中文大学', 'CUHK'],
  'The Hong Kong Polytechnic University': ['香港理工大学', 'PolyU'],
  'The Hong Kong University of Science and Technology': ['香港科技大学', 'HKUST'],
  'The University of Hong Kong': ['香港大学', 'HKU'],
  'National University of Singapore': ['新加坡国立大学', 'NUS'],
  'Nanyang Technological University': ['南洋理工大学', 'NTU'],
}
export const fields: Record<string, string> = {
  'Business Analytics': '商业分析',
  Finance: '金融',
  'Quantitative Finance': '量化金融',
  'Data Science': '数据科学',
  'Computer Science': '计算机科学',
  'Information Systems': '信息系统',
  Economics: '经济学',
  Marketing: '市场营销',
  Management: '管理学',
  Accounting: '会计',
  'Electrical Engineering': '电子工程',
  Statistics: '统计学',
  Mathematics: '数学',
  'Biomedical Engineering': '生物医学工程',
  'Civil Engineering': '土木工程',
  'Industrial Engineering': '工业工程',
  'Materials Science': '材料科学',
  'Mechanical Engineering': '机械工程',
  'Chemical Engineering': '化学工程',
  Physics: '物理学',
}
export const school = (p: Program, locale: Locale = 'zh-CN') =>
  locale === 'en' ? p.school : p.school_zh || names[p.school]?.[0] || p.school
export function programTitle(p: Pick<Program, 'name' | 'name_zh'>, locale: Locale) {
  return locale === 'zh-CN' ? p.name_zh?.trim() || p.name : p.name
}
export const short = (p: Program) =>
  p.qs_rank ? 'QS #' + p.qs_rank : names[p.school]?.[1] || p.school.slice(0, 4)
export const fieldName = (p: Program, locale: Locale) =>
  p.degree || (locale === 'en' ? p.field : fields[p.field] || p.field)
export const label = (p: Program, locale: Locale = 'zh-CN') =>
  school(p, locale) + ' · ' + fieldName(p, locale)
export function byApplication(data: Content, id: number | null) {
  const app = data.applications.find((a) => a.id === id)
  if (!app || app.school_name || app.program_name) return undefined
  return data.programs.find((p) => p.slug === app.slug)
}
export function appName(data: Content, id: number | null, locale: Locale = 'zh-CN') {
  const app = data.applications.find((a) => a.id === id)
  if (app?.school_name || app?.program_name)
    return [app.school_name, app.program_name].filter(Boolean).join(' · ')
  const p = byApplication(data, id)
  return p ? label(p, locale) : translate(locale, id ? '关联申请' : '个人待办')
}
export function appDeadline(app: Application, locale: Locale = 'zh-CN') {
  if (!app.needs_review)
    return app.deadline
      ? translate(locale, '截止') + ' ' + dayText(locale, app.deadline)
      : translate(locale, '截止日待确认')
  const day = app.original_deadline || app.deadline
  return day
    ? translate(locale, '日期待复核 · 原定') + ' ' + dayText(locale, day)
    : translate(locale, '日期待复核')
}
export function taskReview(task: Task, locale: Locale = 'zh-CN') {
  const date = task.original_due_date || task.due_date
  const original = [date && dayText(locale, date), task.original_due_time || task.due_time]
    .filter(Boolean)
    .join(' ')
  return original
    ? translate(locale, '日期待复核 · 原定') + ' ' + original
    : translate(locale, '日期待复核')
}
export function localPrograms(programs: Program[], saved: boolean, query: string) {
  return programs.filter((p) => (saved ? p.favorite : !p.slug.startsWith('qs-')) && contains(p, query))
}
export function contains(p: Program, query: string) {
  const haystack = [
    p.slug,
    p.school,
    p.name,
    p.name_zh,
    p.field,
    label(p),
    p.country,
    short(p),
    p.degree,
    p.domain,
    p.school_zh,
  ]
    .join(' ')
    .toLowerCase()
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => haystack.includes(word))
}
export function beijingDate(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10)
}
export function addDays(day: string, n: number) {
  return new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
}
export function monthJump(day: string, n: number) {
  const date = new Date(day + 'T00:00:00Z')
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + n, 1)).toISOString().slice(0, 10)
}
export function calendarWeeks(day: string) {
  const first = monthJump(day, 0),
    next = monthJump(day, 1)
  const start = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7
  const count = Number(addDays(next, -1).slice(-2))
  return Array.from({ length: Math.ceil((start + count) / 7) }, (_, i) =>
    Array.from({ length: 7 }, (_, j) => {
      const pos = i * 7 + j - start
      return pos < 0 || pos >= count ? '' : addDays(first, pos)
    }),
  )
}
export function dateLabel(day: string | null, now = beijingDate(), locale: Locale = 'zh-CN') {
  if (!day) return translate(locale, '未设日期')
  if (day === now) return translate(locale, '今天')
  if (day === addDays(now, 1)) return translate(locale, '明天')
  if (locale === 'en') return dayText(locale, day, day.slice(0, 4) !== now.slice(0, 4))
  return (
    (day.slice(0, 4) === now.slice(0, 4) ? '' : day.slice(0, 4) + ' 年 ') +
    Number(day.slice(5, 7)) +
    ' 月 ' +
    Number(day.slice(-2)) +
    ' 日'
  )
}
export function ordered(tasks: Task[]) {
  return [...tasks].sort(
    (a, b) =>
      Number(a.done) - Number(b.done) ||
      (a.due_date || '9999').localeCompare(b.due_date || '9999') ||
      (a.due_time || '24:00').localeCompare(b.due_time || '24:00') ||
      a.id - b.id,
  )
}
export function distinctEvents(list: Event[]) {
  return list
    .filter((e) => !e.done && !e.needs_review)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time || '24:00').localeCompare(b.time || '24:00'))
}
export const presentation: Record<string, Record<string, string>> = {
  submission_status: { draft: '未递交', submitted: '已提交', confirmed: '已确认' },
  materials_status: { review: '待核实', pending: '待准备', partial: '部分齐备', complete: '已齐备' },
  payment_status: { review: '待核实', pending: '待缴费', paid: '已缴费', waived: '已豁免' },
  interview_status: {
    none: '暂无安排',
    invited: '收到邀请',
    scheduled: '时间已定',
    completed: '已完成',
  },
  decision_status: {
    verbal: '口头录取 · 待正式信',
    pending: '待公布',
    waitlisted: '候补',
    offer: '已录取',
    rejected: '未录取',
    withdrawn: '已撤回',
  },
}
export const progress: Record<string, string> = {
  submission_status: '申请递交',
  materials_status: '材料',
  payment_status: '申请费',
  interview_status: '面试',
  decision_status: '申请结果',
}
export const refStatus: Record<string, string> = {
  planned: '待邀请',
  invited: '已邀请',
  submitted: '已提交',
  received: '校方已收',
}
