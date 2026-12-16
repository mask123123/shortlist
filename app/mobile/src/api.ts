import type { Content, User } from './domain.ts'

export type WorldSchool = {
  country: string
  domain: string
  name: string
  zh: string
  rank: number
  count: number
  url: string
}
export type WorldSummary = { edition: number; total: number; schools: WorldSchool[] }
export type WorldDegree = {
  name_zh?: string
  slug: string
  domain: string
  name: string
  degree: string
  url: string
  source: string
  fetched: string | null
}
export type WorldPage = { items: WorldDegree[]; total: number }
export const worldPageSize = 20

export type Sharing = {
  local: boolean
  linked: boolean
  live: boolean
  preferences: string[]
  programs: string[]
  phone: string | null
}
export class Unauthenticated extends Error {}
type Transport = (
  url: string,
  init: RequestInit,
) => Promise<Pick<Response, 'headers' | 'status' | 'json' | 'ok' | 'redirected' | 'url'>>

export function apiOrigin(configured: string | undefined, dev = false) {
  const value = (configured?.trim() || (dev ? 'http://127.0.0.1:18377' : '')).replace(/\/$/, '')
  if (!/^https?:\/\/(?:[a-z0-9-]+\.)*[a-z0-9-]+(?::\d{1,5})?$/i.test(value))
    throw new Error('请配置有效的 HTTPS 服务地址。')
  const url = new URL(value)
  if (
    url.origin !==
    value
      .toLowerCase()
      .replace(/^https:(.+):443$/, 'https:$1')
      .replace(/^http:(.+):80$/, 'http:$1')
  )
    throw new Error('请使用完整的标准服务地址。')
  if (url.protocol !== 'https:' && !(dev && ['127.0.0.1', 'localhost'].includes(url.hostname)))
    throw new Error('仅本机调试可以使用 HTTP。')
  return url.origin
}
function sessionHeader(headers: Headers) {
  const match = headers
    .get('set-cookie')
    ?.match(/(?:^|,\s*)shortlist_session=([A-Za-z0-9_-]{32,128})(?:;|$)/)
  if (!match) throw new Error('服务没有返回有效的登录会话。')
  return 'shortlist_session=' + match[1]
}

// Omit the platform cookie jar. An in-memory session belongs to one fixed origin.
export function connect(origin: string, transport: Transport) {
  let cookie = ''
  let generation = 0
  function clear() {
    generation++
    cookie = ''
  }
  async function request<T>(route: string, method = 'GET', body?: unknown, query = ''): Promise<T> {
    if (!/^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(route)) throw new Error('请求路径无效。')
    const login = route === '/auth/login'
    if (!login && !cookie) throw new Unauthenticated('请重新登录。')
    const current = generation
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (cookie) headers.Cookie = cookie
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20000)
    try {
      const url = origin + '/api/v1' + route + query
      const response = await transport(url, {
        headers,
        method,
        signal: controller.signal,
        redirect: 'error',
        credentials: 'omit',
        body: body === undefined ? undefined : JSON.stringify(body),
      }).catch(() => {
        throw new Error('无法连接到 Shortlist，请检查网络及服务地址后重试。')
      })
      if (response.redirected || (response.url && new URL(response.url).origin !== origin))
        throw new Error('服务地址已更改，请检查配置。')
      const data = await response.json().catch(() => null)
      if (current !== generation) throw new Unauthenticated('请重新登录。')
      if (!response.ok) {
        if (!login && response.status === 401) {
          clear()
          throw new Unauthenticated('登录已失效，请重新登录。')
        }
        if (response.status === 429) throw new Error('请求过于频繁，请稍后重试。')
        if (login)
          throw new Error(
            response.status === 401
              ? '邮箱或密码错误，请重新输入。'
              : '登录失败，请检查账号信息或稍后重试。',
          )
        throw new Error(typeof data?.detail === 'string' ? data.detail : '操作失败，请刷新后重试。')
      }
      if (data === null) throw new Error('无法读取服务响应，请稍后重试。')
      if (login) cookie = sessionHeader(response.headers)
      return data as T
    } finally {
      clearTimeout(timer)
    }
  }
  return {
    async login(email: string, password: string) {
      clear()
      const user = await request<User>('/auth/login', 'POST', { email: email.trim(), password })
      try {
        const [verified, profile] = await Promise.all([
          request<User>('/auth/me'),
          request<{ name?: string; onboarded: boolean }>('/profile'),
        ])
        if (verified.id !== user.id) throw new Error('账号校验失败，请重新登录。')
        if (!profile.onboarded) throw new Error('请先在网页或桌面端完成首次建档，再登录手机端。')
        return { ...verified, name: profile.name || verified.name }
      } catch (e) {
        if (cookie) await request('/auth/logout', 'POST').catch(() => null)
        clear()
        throw e
      }
    },
    async logout() {
      const result = request('/auth/logout', 'POST')
      try {
        await result
      } finally {
        clear()
      }
    },
    async load(): Promise<Content> {
      const [programs, tasks, applications, events, offers, recommenders] = await Promise.all([
        request<Content['programs']>('/programs'),
        request<Content['tasks']>('/tasks'),
        request<Content['applications']>('/applications'),
        request<Content['events']>('/calendar'),
        request<Content['offers']>('/offers'),
        request<Content['recommenders']>('/recommenders'),
      ])
      return { programs, tasks, applications, events, offers, recommenders }
    },
    origin,
    sharing: () => request<Sharing>('/sharing'),
    advisor: (command: 'START' | 'STATUS' | '进度') =>
      request<{ reply: string }>('/sharing/local', 'POST', { command }),
    worldSchools: () => request<WorldSummary>('/qs/schools'),
    worldDegrees: (text: string, offset: number, domain = '') => {
      const q = encodeURIComponent(
        Array.from(text.trim().replace(/[\uD800-\uDFFF]/gu, ''))
          .slice(0, 120)
          .join(''),
      )
      const start = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0
      const query =
        '?q=' +
        q +
        '&domain=' +
        encodeURIComponent(domain) +
        '&limit=' +
        worldPageSize +
        '&offset=' +
        start
      return request<WorldPage>('/qs/programs', 'GET', undefined, query)
    },
    toggleTask: (id: number, done: boolean) => request('/tasks/' + id, 'PATCH', { done }),
    favorite: (slug: string, on: boolean) =>
      request('/favorites/' + encodeURIComponent(slug), on ? 'PUT' : 'DELETE'),
    addApplication: (slug: string) => request('/applications', 'POST', { slug }),
    stage: (id: number, status: string) => request('/applications/' + id, 'PATCH', { status }),
    addTask: (title: string, application_id: number | null, due_date: string | null) =>
      request('/tasks', 'POST', { title: title.trim(), application_id, due_date }),
  }
}
export type Client = ReturnType<typeof connect>
