'use client'
import { t as tr, locale, isEnglish } from './i18n'

import { useEffect, useState } from 'react'
import {
  BookOpen,
  Check,
  ChevronRight,
  Globe,
  Link2,
  LockKeyhole,
  RefreshCw,
  Search,
} from 'lucide-react'
import { api, current, message, type Account } from './client'
import { Dialog } from './ui'
import './github-connection.css'

type Identity = { id: number; login: string }
type Status = {
  available: boolean
  connected: boolean
  account: Identity | null
  checked_at: string | null
}
type Repository = {
  id: number
  name: string
  private: boolean
  archived: boolean
  description: string | null
  language: string | null
  updated_at: string | null
}
type Listing = { account: Identity; repositories: Repository[]; truncated: boolean; checked_at: string }
const date = (s: string) =>
  new Date(s).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })

function RepositoryPicker({ result, close }: { result: Listing; close: () => void }) {
  const [query, search] = useState('')
  const [scope, filter] = useState('')
  const list = result.repositories.filter(
    (r) =>
      (!scope || (r.private ? 'private' : 'public') === scope) &&
      [r.name, r.language, r.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <Dialog title={tr('我的 GitHub 仓库')} onClose={close}>
      <p className="hint">
        @{result.account.login} ·{' '}
        {result.truncated
          ? tr('仅显示最近更新的 100 个本人仓库')
          : tr('共') + ' ' + result.repositories.length + ' ' + tr('个本人仓库')}{' '}
        {tr('· 只读')}{' '}
      </p>
      <div className="gh-filters">
        <label>
          <Search size={16} />
          <input
            autoFocus
            type="search"
            placeholder={tr('搜索仓库、简介或语言')}
            aria-label={tr('搜索仓库')}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select aria-label={tr('仓库可见性')} value={scope} onChange={(e) => filter(e.target.value)}>
          <option value="">{tr('全部仓库')}</option>
          <option value="private">{tr('私有')}</option>
          <option value="public">{tr('公开')}</option>
        </select>
      </div>
      <div className="gh-list">
        {list.map((r) => (
          <article key={r.id}>
            {r.private ? (
              <LockKeyhole size={17} aria-label={tr('私有')} />
            ) : (
              <Globe size={17} aria-label={tr('公开')} />
            )}
            <div>
              <strong>{r.name}</strong>
              {r.description && <p>{r.description}</p>}
              <small>
                {[
                  r.private ? tr('私有') : tr('公开'),
                  r.archived ? tr('已归档') : '',
                  r.language,
                  r.updated_at && date(r.updated_at) + ' ' + tr('更新'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </div>
          </article>
        ))}
        {!list.length && (
          <p role="status">
            {result.repositories.length ? tr('没有匹配的仓库。') : tr('当前登录未返回本人仓库。')}
          </p>
        )}
      </div>
      <p className="hint">{tr('这里只展示仓库概要。关闭后清空列表，不会读取源文件或自动写入文书。')}</p>
    </Dialog>
  )
}

export default function GitHubConnection({ user }: { user: Account }) {
  const [value, set] = useState<Status>()
  const [identity, inspect] = useState<Identity>()
  const [result, show] = useState<Listing>()
  const [confirming, confirm] = useState(false)
  const [pending, begin] = useState('')
  const [error, fail] = useState('')
  const [retry, again] = useState(0)
  const desktop = typeof window !== 'undefined' && !!(window as any).shortlist?.showLocalInvite
  useEffect(() => {
    if (!desktop) return
    let alive = true
    api<Status>('/github')
      .then((data) => {
        if (alive && current(user)) set(data)
      })
      .catch((e) => {
        if (alive && current(user)) fail(message(e))
      })
    return () => {
      alive = false
    }
  }, [user, desktop, retry])
  if (!desktop || value?.available === false) return null
  const actor = value?.account
  async function run(action: 'inspect' | 'connect' | 'repositories' | 'unlink') {
    if (pending || !current(user)) return
    begin(action)
    fail('')
    try {
      if (action === 'inspect') {
        inspect(await api<Identity>('/github/inspect', 'POST', {}))
      } else if (action === 'repositories' && actor) {
        const data = await api<Listing>('/github/repositories', 'POST', {})
        if (!current(user)) return
        if (data.account.id !== actor.id) throw new Error(tr('GitHub 账号已更换，请重新绑定。'))
        set({ connected: true, available: true, account: data.account, checked_at: data.checked_at })
        show(data)
      } else if (action === 'connect' && identity) {
        set(await api<Status>('/github/connect', 'POST', { id: identity.id }))
        inspect(undefined)
      } else if (action === 'unlink') {
        set(await api<Status>('/github', 'DELETE'))
        confirm(false)
        show(undefined)
        inspect(undefined)
      }
    } catch (e) {
      if (current(user)) {
        if (action === 'connect') inspect(undefined)
        fail(message(e))
      }
    } finally {
      begin('')
    }
  }
  return (
    <section className="gh-connect" aria-label={tr('GitHub 连接')}>
      <hr />
      <div className="row between wrap">
        <h2>
          <Link2 size={20} /> GitHub
        </h2>
        {actor && (
          <span className="gh-linked">
            <Check size={14} />
            {tr('已绑定 · 只读')}{' '}
          </span>
        )}
      </div>
      <div className="gh-account">
        <div>
          {actor ? (
            <>
              <strong>@{actor.login}</strong>
              <small>
                {value?.checked_at
                  ? tr('上次核验') + ' ' + date(value.checked_at)
                  : tr('已绑定本机账号')}
              </small>
            </>
          ) : identity ? (
            <>
              <strong>@{identity.login}</strong>
              <small>{tr('确认将本机登录的账号绑定至当前档案')}</small>
            </>
          ) : (
            <p>{tr('使用这台 Mac 上已登录的 GitHub CLI 连接你的账号。')}</p>
          )}
        </div>
        <div className="row wrap">
          {actor ? (
            <>
              <button className="secondary" disabled={!!pending} onClick={() => run('repositories')}>
                <BookOpen />
                {pending === 'repositories' ? tr('正在核验…') : tr('查看仓库')}
                <ChevronRight />
              </button>
              <button
                className="link"
                disabled={!!pending}
                onClick={() => {
                  fail('')
                  confirm(true)
                }}
              >
                {tr('解除绑定')}{' '}
              </button>
            </>
          ) : identity ? (
            <>
              <button className="primary" disabled={!!pending} onClick={() => run('connect')}>
                {tr('确认绑定')}{' '}
              </button>
              <button className="link" disabled={!!pending} onClick={() => inspect(undefined)}>
                {tr('取消')}{' '}
              </button>
            </>
          ) : value ? (
            <button className="secondary" disabled={!!pending} onClick={() => run('inspect')}>
              <RefreshCw />
              {pending ? tr('读取中…') : tr('识别 GitHub 账号')}
            </button>
          ) : error ? (
            <button
              className="link"
              onClick={() => {
                fail('')
                again((x) => x + 1)
              }}
            >
              {tr('重试')}{' '}
            </button>
          ) : (
            <small>{tr('读取连接…')}</small>
          )}
        </div>
      </div>
      <small>
        {tr('查看时重新核对身份。只读取本人仓库的名称、简介、语言和状态，不上传档案或附件。')}
      </small>
      {error && !confirming && <p role="alert">{error}</p>}
      {result && <RepositoryPicker result={result} close={() => show(undefined)} />}
      {confirming && (
        <Dialog title={tr('解除 GitHub 绑定')} onClose={() => confirm(false)}>
          <p>
            {tr('仅断开此工作台与 @')}
            {actor?.login} {tr('的连接。保留本机 GitHub CLI 登录、仓库和申请材料。')}
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="row between">
            <button className="secondary" disabled={!!pending} onClick={() => confirm(false)}>
              {tr('取消')}{' '}
            </button>
            <button className="link danger" disabled={!!pending} onClick={() => run('unlink')}>
              {tr('确认解除')}{' '}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  )
}
