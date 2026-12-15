import { LanguagePicker } from './LanguagePicker'
import { isEnglish, t as tr } from './i18n'
import { Landmark, CircleX, ExternalLink, X, ChevronRight, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { schoolInfo } from './schools'
import { Program, Data, message } from './client'
export type Screen =
  | 'home'
  | 'mail'
  | 'calendar'
  | 'explore'
  | 'favorites'
  | 'apps'
  | 'offers'
  | 'docs'
  | 'writer'
  | 'memory'
  | 'auto'
  | 'settings'
  | 'portal'
  | 'interview'
  | 'monitor'
  | 'skills'
  | 'community'
export type Shared = {
  data: Data
  notify: (s: string) => void
  refresh: () => Promise<void>
  reloadCatalog: () => Promise<void>
  go: (s: Screen, slug?: string) => void
  selected: string
  pick: (slug: string) => void
  edit: () => void
}
export function ProgramName({ p }: { p: Pick<Program, 'name' | 'name_zh'> }) {
  const translated = !isEnglish() && p.name_zh && p.name_zh !== p.name
  return (
    <span className="program-name">
      <strong>{translated ? p.name_zh : p.name}</strong>
      {translated && (
        <span className="program-original" lang="en">
          {p.name}
        </span>
      )}
    </span>
  )
}

export function Mark({ p }: { p: Program }) {
  const info = schoolInfo(p.school)
  const [failed, setFailed] = useState<string>()
  if (!info || failed === info.mark) {
    return (
      <span className="mark mark-unknown" aria-hidden>
        <Landmark size={27} strokeWidth={1.65} />
      </span>
    )
  }
  return (
    <span aria-hidden className={'mark ' + info.short}>
      <img key={info.mark} src={'/marks/' + info.mark} alt="" onError={() => setFailed(info.mark)} />
    </span>
  )
}
export function Logo() {
  return (
    <div className="brand">
      <img src="/art/logo.svg" alt="" />
      Shortlist
    </div>
  )
}
export function Banner({
  title,
  sub,
  children,
}: {
  title: string
  sub?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="banner">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children}
    </header>
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children}
    </div>
  )
}
export function Pane({
  title,
  onClose,
  children,
  open = true,
}: {
  title: string
  onClose?: () => void
  children: ReactNode
  open?: boolean
}) {
  return (
    <aside className={'pane' + (open ? ' shown' : '')}>
      <header className="row between">
        <h2>{title}</h2>
        {onClose && (
          <button className="icon" aria-label={tr('关闭详情')} onClick={onClose}>
            <X />
          </button>
        )}
      </header>
      {children}
    </aside>
  )
}
export function LinkOut({ href, children }: { href?: string; children: ReactNode }) {
  return href && /^https?:\/\//.test(href) ? (
    <a className="link" href={href} target="_blank" rel="noopener noreferrer">
      {children} <ExternalLink size={14} />
    </a>
  ) : null
}
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog aria-label={title} ref={ref} onCancel={onClose}>
      <header className="row between">
        <h2>{title}</h2>
        <button className="icon" onClick={onClose} aria-label={tr('关闭')}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  )
}
export function Action({
  children,
  run,
  notify,
  className = 'primary',
  disabled = false,
}: {
  children: ReactNode
  run: () => Promise<unknown>
  notify: (s: string) => void
  className?: string
  disabled?: boolean
}) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      disabled={busy || disabled}
      className={className}
      onClick={async () => {
        setBusy(true)
        try {
          await run()
        } catch (e) {
          notify(message(e))
        } finally {
          setBusy(false)
        }
      }}
    >
      {busy ? tr('处理中…') : children}
    </button>
  )
}
export function Auth({
  login,
}: {
  login: (body: Record<string, string>, register: boolean) => Promise<void>
}) {
  const [register, setRegister] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [localInvite, setLocalInvite] = useState<(() => Promise<void>) | null>(null)
  useEffect(() => {
    const bridge = (window as Window & { shortlist?: { showLocalInvite?: () => Promise<void> } })
      .shortlist
    if (bridge?.showLocalInvite) setLocalInvite(() => bridge.showLocalInvite!)
  }, [])
  return (
    <main className="auth">
      <div className="painting">
        <Logo />
      </div>
      <section>
        <LanguagePicker />
        <form
          className="auth-box"
          onSubmit={async (e) => {
            e.preventDefault()
            setError('')
            setBusy(true)
            try {
              await login(
                Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>,
                register,
              )
            } catch (e) {
              setError(e instanceof Error ? e.message : message(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          <div className="eyebrow">
            <Sparkles size={16} />
            {localInvite ? tr('Mac 独立版 · 邀请内测') : tr('邀请制内测')}
          </div>
          <h1>{register ? tr('创建你的申请档案') : tr('欢迎回到 Shortlist')}</h1>
          <p>
            {localInvite
              ? register
                ? tr('在这台 Mac 上创建账号，档案和材料保存在本机。')
                : tr('登录本机工作台，继续你的申请。')
              : register
                ? tr('先建立账号，稍后可以导入现有资料。')
                : tr('登录后，继续你的申请。')}
          </p>
          {register && (
            <label>
              {tr('你的名字')}{' '}
              <input
                name="name"
                autoComplete="name"
                maxLength={90}
                placeholder={tr('希望我们怎么称呼你')}
                required
              />
            </label>
          )}
          <label>
            {tr('邮箱')}{' '}
            <input
              name="email"
              type="email"
              autoComplete="email"
              placeholder="name@example.com"
              required
            />
          </label>
          <label>
            {tr('密码')}{' '}
            <input
              name="password"
              type="password"
              minLength={8}
              maxLength={128}
              autoComplete={register ? 'new-password' : 'current-password'}
              placeholder={tr('至少 8 个字符')}
              required
            />
          </label>
          {register && (
            <div className="auth-invitation">
              <div className="row between">
                <label htmlFor="invite-code">{tr('邀请码')}</label>
                {localInvite && (
                  <button
                    type="button"
                    className="link"
                    onClick={async () => {
                      try {
                        await localInvite()
                      } catch {
                        setError(tr('请从屏幕顶部的 Shortlist 菜单查看本机邀请码。'))
                      }
                    }}
                  >
                    {tr('查看本机邀请码')}{' '}
                  </button>
                )}
              </div>
              <input
                id="invite-code"
                name="invite_code"
                autoComplete="off"
                placeholder={localInvite ? tr('复制后按 ⌘V 粘贴邀请码') : tr('输入内测邀请码')}
                required
              />
            </div>
          )}
          {error && (
            <div className="error" role="alert">
              <CircleX size={18} />
              {tr(error)}
            </div>
          )}
          <button disabled={busy} className="primary">
            {busy ? tr('请稍候…') : register ? tr('创建账号') : tr('登录')}
            <ChevronRight size={18} />
          </button>
          <button
            className="link"
            type="button"
            onClick={() => {
              setRegister(!register)
              setError('')
            }}
          >
            {register
              ? tr('已有账号，返回登录')
              : localInvite
                ? tr('首次使用？创建本机账号')
                : tr('有邀请码？创建账号')}
          </button>
        </form>
      </section>
    </main>
  )
}
