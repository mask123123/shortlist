import { schoolInfo } from './schools'
import { catalog } from './locales/catalog'
import { t as tr, isEnglish } from './i18n'
import { openDB } from 'idb'
export type Account = { id: number; name: string; email: string }
export type Profile = Record<string, any>
export type Check = { field: string; status: string; message: string }
export type Program = {
  personal?: boolean
  qs_rank?: number
  domain?: string
  school_zh?: string
  name_zh?: string
  degree?: string
  archived?: boolean
  slug: string
  school: string
  name: string
  field: string
  country: string
  url: string
  cycle?: string
  duration_months?: number
  tuition?: number
  tuition_currency?: string
  tuition_basis?: string
  tuition_text?: string
  deadlines: { date: string; round: string }[]
  next_deadline: string | null
  ielts?: number
  ielts_min?: number
  toefl?: number
  test_policy?: string
  english_policy?: string
  requirements?: string
  courses: { name: string; type?: string }[]
  credits?: number
  structure?: string
  status: string
  verified_at: string | null
  evidence: {
    field: string
    value: unknown
    url: string
    quote: string
    status: string
    checked_at?: string
  }[]
  warnings: string[]
  monitor?: { status: string; checked_at?: string; changed: string[]; total: number; failed: number }
  cycle_applicable?: boolean
  reference_count?: number
  application_fee?: number
  application_fee_currency?: string
  match: { score: number; tier: string; risks: string[]; unknowns: string[]; checks: Check[] }
  favorite: boolean
  application_id: number | null
}
export type Task = {
  needs_review?: boolean
  review_reason?: string
  original_due_date?: string
  original_due_time?: string | null
  program_slug?: string
  due_time?: string
  id: number
  title: string
  done: boolean
  due_date: string | null
  application_id: number | null
}
export type Material = {
  id: number
  group_id: string
  name: string
  type: string
  version: number
  size: number
  filename: string
  sha256: string
  created_at: string
}
export type Application = {
  school_name?: string | null
  program_name?: string | null
  needs_review?: boolean
  original_deadline?: string
  review_reason?: string
  submission_status?: string
  interview_status?: string
  decision_status?: string
  id: number
  slug: string
  status: string
  deadline: string | null
  notes: string
  tasks: Task[]
  documents: Material[]
}
export type Data = {
  user: Account
  profile: Profile
  programs: Program[]
  tasks: Task[]
  applications: Application[]
  files: Material[]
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
export const statusMap: Record<string, string> = {
  changed: '原文变更',
  verified: '已核实',
  partial: '部分核实',
  conflict: '来源冲突',
  unavailable: '检查失败',
  unverified: '待核实',
  expired: '已过期',
}
export const fields: Record<string, string> = {
  'Mechanical Engineering': '机械工程',
  'Civil Engineering': '土木工程',
  Economics: '经济学',
  'Chemical Engineering': '化学工程',
  'Quantitative Finance': '量化金融',
  Mathematics: '数学',
  Management: '管理学',
  'Materials Science': '材料科学',
  'Electrical Engineering': '电子工程',
  Marketing: '市场营销',
  'Business Analytics': '商业分析',
  Physics: '物理学',
  'Data Science': '数据科学',
  'Industrial Engineering': '工业工程',
  'Computer Science': '计算机科学',
  'Biomedical Engineering': '生物医学工程',
  Statistics: '统计学',
  Finance: '金融',
  Accounting: '会计',
  'Information Systems': '信息系统',
}
export function school(p: Program) {
  if (p.school_zh && !isEnglish()) return p.school_zh
  const info = schoolInfo(p.school)
  return info ? (isEnglish() ? info.en : info.zh) : p.school
}
export function programTitle(p: Program) {
  if (p.qs_rank)
    return (
      school(p) +
      ' · ' +
      p.name +
      (p.degree && p.degree !== 'Master' && !p.name.includes(p.degree) ? ' (' + p.degree + ')' : '')
    )
  return school(p) + ' · ' + (isEnglish() ? p.field : fields[p.field] || p.field)
}
export function tuition(p: Program) {
  return (
    catalog(p.tuition_text) ||
    (p.tuition ? (p.tuition_currency || '') + ' ' + p.tuition.toLocaleString('en') : tr('待核实'))
  )
}
export function localDate(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
// Each sign-in creates a fresh account object, even when signing into the same account.
// Only authentication can bind a session. A refresh or a delayed file operation never can.
let active: Account | undefined
let requests = new AbortController()
export function current(user: Account) {
  return active === user
}
export function requireCurrent(user: Account) {
  if (!current(user)) throw new DOMException(tr('登录会话已更换，本次操作已取消'), 'AbortError')
}
export function accountHeaders(): Record<string, string> {
  return active ? { 'x-shortlist-user': String(active.id) } : {}
}
export function unbind() {
  // An application window must not retain one student's details across accounts.
  if (active && typeof window !== 'undefined') {
    const bridge = (window as Window & { shortlist?: { closeApplication?: () => Promise<void> } })
      .shortlist
    void bridge?.closeApplication?.()?.catch(() => {})
  }
  active = undefined
  requests.abort()
  requests = new AbortController()
}
export function bindAccount(user: Account) {
  unbind()
  active = user
}
export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const { signal } = requests
  const authentication = ['/auth/register', '/auth/login', '/auth/me'].includes(path)
  if (!active && !authentication) throw new DOMException(tr('请重新登录'), 'AbortError')
  const r = await fetch('/api/v1' + path, {
    signal,
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { ...accountHeaders(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await r.json().catch(() => null)
  signal.throwIfAborted()
  if (!r.ok) {
    if (r.status === 401 && !authentication) window.dispatchEvent(new Event('expired'))
    throw Object.assign(
      new Error(typeof json?.detail === 'string' ? tr(json.detail) : tr('服务暂时不可用，请稍后重试')),
      { status: r.status },
    )
  }
  return json
}
function withPersonal(rows: Program[], applications: Application[]): Program[] {
  const catalog = rows.filter((p) => !p.personal)
  for (const a of applications) {
    if (!a.school_name || !a.program_name || !a.slug.startsWith('personal-')) continue
    catalog.push({
      personal: true,
      school: a.school_name,
      slug: a.slug,
      name: a.program_name,
      field: a.program_name,
      country: '',
      url: '',
      deadlines: [],
      next_deadline: null,
      courses: [],
      evidence: [],
      warnings: [],
      status: 'unverified',
      verified_at: null,
      match: { score: 0, tier: '', risks: [], unknowns: [], checks: [] },
      favorite: false,
      application_id: a.id,
    })
  }
  return catalog
}
export async function getData(user: Account, prior?: Data): Promise<Data> {
  requireCurrent(user)
  const reuse = prior?.user === user
  const [profile, rows, favorites, applications, tasks, files] = await Promise.all([
    api<Profile>('/profile'),
    reuse ? null : api<Program[]>('/programs'),
    reuse ? api<string[]>('/program-flags') : null,
    api<Application[]>('/applications'),
    api<Task[]>('/tasks'),
    api<Material[]>('/documents'),
  ])
  requireCurrent(user)
  if (rows)
    return { user, profile, programs: withPersonal(rows, applications), applications, tasks, files }
  if (!reuse || !prior) throw new Error(tr('会话已变化，请刷新'))
  const favs = new Set(favorites)
  const ids = new Map(applications.map((a) => [a.slug, a.id]))
  const savedWorld = new Set([...favs, ...ids.keys()].filter((s) => s.startsWith('qs-')))
  const previousWorld = prior.programs.filter((p) => p.qs_rank)
  const changes =
    savedWorld.size !== previousWorld.length || previousWorld.some((p) => !savedWorld.has(p.slug))
  const programs =
    changes || JSON.stringify(profile) !== JSON.stringify(prior.profile)
      ? await api<Program[]>('/programs')
      : prior.programs.map((p) => ({
          ...p,
          favorite: favs.has(p.slug),
          application_id: ids.get(p.slug) ?? null,
        }))
  return { user, profile, programs: withPersonal(programs, applications), applications, tasks, files }
}
export const message = (err: unknown) =>
  err instanceof Error ? tr(err.message) : tr('操作失败，请重试')
function vault() {
  return openDB('shortlist-files', 1, {
    upgrade(db) {
      db.createObjectStore('files')
    },
  })
}
async function key(user: Account, sha: string) {
  const text = new TextEncoder().encode(user.id + '|' + user.email + '|' + sha)
  return hex(await crypto.subtle.digest('SHA-256', text))
}
function hex(data: ArrayBuffer) {
  return Array.from(new Uint8Array(data), (x) => x.toString(16).padStart(2, '0')).join('')
}
export async function saveFile(user: Account, file: File, docs: Material[], prev?: Material) {
  requireCurrent(user)
  if (!file.size || file.size > 50 * 1024 * 1024) throw new Error(tr('请选择非空且不超过 50 MB 的文件'))
  const type = prev?.type || (await (await import('./filing')).classifyFile(file))
  requireCurrent(user)
  const sha256 = hex(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
  requireCurrent(user)
  const id = await key(user, sha256)
  const db = await vault()
  try {
    requireCurrent(user)
    await db.put('files', file, id)
  } finally {
    db.close()
  }
  requireCurrent(user)
  if (!prev && docs.some((x) => x.sha256 === sha256)) return null
  return api<Material>('/documents', 'POST', {
    name: prev?.name || file.name,
    type: prev?.type || type,
    document_id: prev?.id,
    filename: file.name,
    size: file.size,
    sha256,
  })
}
export async function download(user: Account, doc: Material) {
  const file = (await localOriginals(user, [doc])).get(doc.sha256)
  requireCurrent(user)
  if (!file) throw new Error(tr('本机没有此文件，请在原设备上下载，或重新导入相同原件。'))
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = doc.filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

// Local-only backup access. Compute all keys before opening an IndexedDB transaction.
export async function localOriginals(user: Account, docs: Material[]) {
  const hashes = [...new Set(docs.map((d) => d.sha256).filter((hash) => /^[a-f0-9]{64}$/.test(hash)))]
  const ids = await Promise.all(hashes.map((hash) => key(user, hash)))
  const db = await vault()
  try {
    const tx = db.transaction('files', 'readonly')
    const entries = await Promise.all(ids.map((id) => tx.store.get(id)))
    const result = new Map<string, Blob>()
    entries.forEach((file, i) => {
      if (file instanceof Blob) result.set(hashes[i], file)
    })
    if ((window as any).shortlist?.showLocalInvite) {
      for (const hash of hashes) {
        if (result.has(hash)) continue
        requireCurrent(user)
        const doc = docs.find((doc) => doc.sha256 === hash)!
        const response = await fetch('/api/v1/documents/' + doc.id + '/original', {
          credentials: 'same-origin',
          headers: accountHeaders(),
          signal: requests.signal,
          cache: 'no-store',
        })
        if (response.status === 404) continue
        if (!response.ok) throw new Error(tr('无法读取本机原件，请检查登录状态。'))
        const bytes = await response.arrayBuffer()
        if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== hash)
          throw new Error(tr('原件校验失败'))
        result.set(hash, new File([bytes], doc.filename))
      }
    }
    requireCurrent(user)
    return result
  } finally {
    db.close()
  }
}
export async function restoreOriginals(user: Account, files: Map<string, File>) {
  if (!files.size) return 0
  const entries = await Promise.all(
    [...files].map(async ([hash, file]) => ({ id: await key(user, hash), file })),
  )
  const db = await vault()
  try {
    requireCurrent(user)
    const tx = db.transaction('files', 'readwrite')
    // Never overwrite an existing local copy. All new originals commit together.
    try {
      const added = await Promise.all(
        entries.map(async ({ id, file }) => {
          if ((await tx.store.getKey(id)) !== undefined) return false
          await tx.store.add(file, id)
          return true
        }),
      )
      await tx.done
      return added.filter(Boolean).length
    } catch (error) {
      try {
        tx.abort()
      } catch {}
      await tx.done.catch(() => {})
      throw error
    }
  } finally {
    db.close()
  }
}
