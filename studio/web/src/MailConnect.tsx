import { t as tr, locale } from './i18n'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  CheckCircle2,
  CircleAlert,
  Inbox,
  MailCheck,
  MailPlus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { api, current, type Account } from './client'
import { Dialog } from './ui'

type Mailbox = {
  available: boolean
  connected: boolean
  email: string | null
  remembered: boolean
  can_remember: boolean
}
type Preview = {
  days: number
  limit: number
  messages: { id: string; subject: string; sender: string; date: string }[]
}
type Outcome = { imported: number; duplicates: number; failed: number }
type Operation = 'connect' | 'preview' | 'import' | 'disconnect'
const progress = {
  connect: '正在验证邮箱…',
  preview: '正在预览来信…',
  import: '正在同步所选邮件…',
  disconnect: '正在断开邮箱…',
}
const received = () =>
  new Intl.DateTimeFormat(locale(), {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Shanghai',
    hourCycle: 'h23',
  })

// Never offer a place to enter a mailbox credential on the hosted site or in Docker mode.
export function standaloneMail() {
  if (typeof window === 'undefined') return false
  const desktop = (window as Window & { shortlist?: { showLocalInvite?: unknown } }).shortlist
  return (
    ['127.0.0.1', 'localhost'].includes(window.location.hostname) &&
    typeof desktop?.showLocalInvite === 'function'
  )
}

function failure(operation: Operation, status?: number) {
  // Do not render raw upstream diagnostics, which could repeat an authorization code.
  if (status === 409) return tr('连接或预览已过期。请重新预览，必要时重新连接邮箱。')
  if (status === 429) return tr('邮箱正在处理其他请求，请稍后再试。')
  if (status === 503) return tr('本机服务或钥匙串不可用，请解锁钥匙串后重试。')
  if (status === 422 && operation === 'connect')
    return tr('邮箱验证失败。请核对邮箱地址，确认已开启 IMAP，并使用新生成的客户端授权码。')
  if (status === 403 || status === 404) return tr('当前服务不支持邮箱连接，请使用 Mac 独立版。')
  if (operation === 'import') return tr('无法确认同步结果。请先核对收件箱，再重新预览。')
  if (operation === 'disconnect') return tr('未能确认邮箱已断开。请检查本机服务并重试。')
  return tr('暂时无法读取邮箱。请检查网络和邮箱的 IMAP 设置后重试。')
}

export default function MailConnect({
  user,
  disabled,
  onSync,
  notify,
}: {
  user: Account
  disabled: boolean
  onSync: () => void
  notify: (text: string) => void
}) {
  const [account, setAccount] = useState<Mailbox>()
  const [attempt, setAttempt] = useState(0)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<Operation>()
  const [issue, setIssue] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const [ids, setIds] = useState<string[]>([])
  const [summary, setSummary] = useState('')
  const email = useRef<HTMLInputElement>(null)
  const code = useRef<HTMLInputElement>(null)
  const [remember, setRemember] = useState(false)
  const previewRequest = useRef(0)
  const active = useRef(false)
  const connected = account?.connected
  const blocked = !!pending || disabled
  const live = () => active.current && current(user)

  useEffect(() => {
    active.current = true
    let cancelled = false
    api<Mailbox>('/mailbox')
      .then((state) => {
        if (!cancelled && current(user)) setAccount(state)
      })
      .catch(() => {
        if (!cancelled && current(user))
          setIssue(tr('无法读取邮箱连接状态。请检查本机服务和钥匙串权限。'))
      })
    return () => {
      cancelled = true
      active.current = false
    }
  }, [user, attempt])

  function clearSelection() {
    setPreview(undefined)
    setIds([])
  }

  function close() {
    if (code.current) code.current.value = ''
    previewRequest.current++
    setRemember(false)
    setOpen(false)
    setIssue('')
    clearSelection()
  }

  async function run(operation: Operation, action: () => Promise<void>) {
    if (!live() || blocked) return
    setIssue('')
    setSummary('')
    setPending(operation)
    try {
      await action()
    } catch (error) {
      if (!live()) return
      const status = (error as { status?: number })?.status
      setIssue(failure(operation, status))
      if (operation === 'import') onSync()
      if (status === 409 || operation === 'import') clearSelection()
      // A lost mutation response may still have changed the server-side connection.
      if (status === 409 || operation === 'connect' || operation === 'disconnect') {
        const state = await api<Mailbox>('/mailbox').catch(() => undefined)
        if (state && live()) setAccount(state)
      }
    } finally {
      if (live()) setPending(undefined)
    }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (blocked || !code.current || !email.current || !account?.available) return
    const address = email.current.value.trim()
    if (!/^[a-z0-9._+-]{1,64}@(163|qq)\.com$/i.test(address)) {
      code.current.value = ''
      setIssue(tr('请填写完整的 @163.com 或 @qq.com 邮箱地址。'))
      email.current.focus()
      return
    }
    if (!/^[!-~]{6,128}$/.test(code.current.value.trim())) {
      code.current.value = ''
      setIssue(tr('请输入 6 至 128 位客户端授权码，不含空格。'))
      code.current.focus()
      return
    }
    void run('connect', async () => {
      const request = api<Mailbox>('/mailbox/connect', 'POST', {
        email: address,
        authorization_code: code.current!.value.trim(),
        remember: account.can_remember && remember,
      })
      code.current!.value = ''
      const state = await request
      if (!live()) return
      setAccount(state)
      if (!state.connected) setIssue(tr('连接未建立，请检查邮箱授权后重试。'))
    })
  }

  function loadPreview() {
    setOpen(true)
    const request = ++previewRequest.current
    clearSelection()
    void run('preview', async () => {
      const result = await api<Preview>('/mailbox/preview', 'POST', {})
      if (live() && previewRequest.current === request) setPreview(result)
    })
  }

  function sync() {
    if (!preview || !ids.length) return
    void run('import', async () => {
      const result = await api<Outcome>('/mailbox/import', 'POST', { ids })
      if (!live()) return
      const text = tr('新增 {added} 封，重复 {duplicates} 封，未导入 {failed} 封。', {
        added: result.imported,
        duplicates: result.duplicates,
        failed: result.failed,
      })
      onSync()
      clearSelection()
      if (result.failed) {
        setIssue(text + tr('含验证码或登录信息的邮件会跳过。请先核对收件箱，超出大小限制时可分批同步。'))
      } else {
        close()
        setSummary(text)
      }
    })
  }

  function disconnect() {
    void run('disconnect', async () => {
      const state = await api<Mailbox>('/mailbox', 'DELETE')
      if (!live()) return
      setAccount(state)
      if (state.connected) {
        setIssue(tr('邮箱仍处于连接状态，请稍后重试。'))
        return
      }
      close()
      notify(tr('已断开邮箱，已导入的记录仍保留在收件箱。'))
    })
  }

  const error = issue && (
    <div className="mail-notice" role="alert">
      <CircleAlert size={17} />
      {issue}
    </div>
  )
  if (!account)
    return issue ? (
      <div className="mail-notice" role="alert">
        <CircleAlert size={17} />
        {issue}
        <button
          className="link"
          onClick={() => {
            setIssue('')
            setAttempt(attempt + 1)
          }}
        >
          {tr('重试')}{' '}
        </button>
      </div>
    ) : null
  if (!account.available) return null

  const status = account.remembered ? tr('已存入本机钥匙串') : tr('仅本次登录')
  const action = (
    <button className="primary" disabled={blocked} onClick={loadPreview}>
      <Inbox size={17} />
      {preview ? tr('重新预览') : tr('预览来信')}
    </button>
  )
  return (
    <>
      <div className="mail-connect">
        <span aria-hidden className="mail-square">
          {connected ? <MailCheck /> : <MailPlus />}
        </span>
        <div className="mail-list-text">
          <strong>{connected ? account.email : tr('163 / QQ 邮箱')}</strong>
          <small>{connected ? tr('已连接 ·') + ' ' + status : tr('只读预览港新 8 所院校的来信')}</small>
        </div>
        <div className="row">
          <button
            className={connected ? 'secondary' : 'primary'}
            disabled={blocked}
            onClick={() => {
              setIssue('')
              clearSelection()
              setOpen(true)
            }}
          >
            {connected ? tr('管理邮箱') : tr('配置邮箱')}
          </button>
          {connected && action}
        </div>
      </div>
      {summary && (
        <div className="mail-result" role="status">
          <CheckCircle2 size={16} />
          {summary}
        </div>
      )}
      {!open &&
        (pending ? (
          <p className="mail-progress" role="status">
            {tr(progress[pending])}
          </p>
        ) : (
          error
        ))}
      {open && (
        <Dialog
          title={!connected ? tr('配置邮箱') : preview ? tr('选择学校来信') : tr('已连接邮箱')}
          onClose={close}
        >
          <div className="mail-connect-body">
            {!connected ? (
              <form autoComplete="off" noValidate onSubmit={connect}>
                <p className="mail-connect-info">
                  <ShieldCheck size={19} />
                  {tr('只读连接 163 或 QQ 邮箱。不会发送邮件、标记已读或删除原件。')}{' '}
                </p>
                <label>
                  {tr('邮箱地址')}{' '}
                  <input
                    ref={email}
                    defaultValue={/@(163|qq)\.com$/i.test(user.email) ? user.email : ''}
                    type="email"
                    placeholder={tr('name@163.com 或 name@qq.com')}
                    required
                    disabled={!!pending}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={72}
                  />
                </label>
                <label>
                  {tr('客户端授权码')}{' '}
                  <input
                    ref={code}
                    type="password"
                    placeholder={tr('请勿填写邮箱登录密码')}
                    required
                    disabled={!!pending}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={128}
                  />
                </label>
                <small>{tr('在邮箱网页版的设置中开启 IMAP 服务，生成客户端授权码。')}</small>
                <div>
                  {account.can_remember && (
                    <label className="mail-select">
                      <input
                        type="checkbox"
                        checked={remember}
                        onChange={(e) => setRemember(e.target.checked)}
                        disabled={!!pending}
                      />
                      {tr('存入这台 Mac 的钥匙串')}{' '}
                    </label>
                  )}
                  <small>
                    {remember
                      ? tr('下次登录可继续使用。断开邮箱会删除钥匙串中的授权码。')
                      : tr('仅本次登录有效。退出登录或关闭应用后需重新授权。')}
                  </small>
                </div>
                {error}
                <button type="submit" className="primary" disabled={!!pending}>
                  {pending ? tr(progress[pending]) : tr('连接邮箱')}
                </button>
              </form>
            ) : (
              <>
                <div className="mail-connected">
                  <CheckCircle2 size={19} />
                  <div>
                    <strong>{account.email}</strong>
                    <small>{status}</small>
                  </div>
                </div>
                {pending && <p role="status">{tr(progress[pending])}</p>}
                {error}
                {preview ? (
                  <>
                    <small>
                      {tr('近')} {preview.days} {tr('天，最多')} {preview.limit}{' '}
                      {tr('封，每封不超过 5 MB。仅按发件域筛选，请核实发件人身份。')}{' '}
                    </small>
                    {preview.messages.length ? (
                      <>
                        <div className="row between">
                          <label className="mail-select">
                            <input
                              type="checkbox"
                              checked={ids.length === preview.messages.length}
                              disabled={blocked}
                              onChange={(e) =>
                                setIds(e.target.checked ? preview.messages.map((m) => m.id) : [])
                              }
                            />
                            {tr('全选')}{' '}
                          </label>
                          <button className="link" onClick={loadPreview} disabled={blocked}>
                            <RefreshCw size={15} />
                            {tr('重新预览')}{' '}
                          </button>
                        </div>
                        <div className="mail-choices">
                          {preview.messages.map((m) => (
                            <label key={m.id} className="mail-select">
                              <input
                                type="checkbox"
                                checked={ids.includes(m.id)}
                                disabled={blocked}
                                onChange={(e) =>
                                  setIds(
                                    e.target.checked ? [...ids, m.id] : ids.filter((id) => id !== m.id),
                                  )
                                }
                              />
                              <span className="mail-list-text">
                                <strong dir="auto">{m.subject || tr('无主题')}</strong>
                                <small dir="auto">{m.sender}</small>
                              </span>
                              <small>{received().format(new Date(m.date))}</small>
                            </label>
                          ))}
                        </div>
                        <small>
                          {tr(
                            '预览 10 分钟内有效，每次同步最多 30 MB。仅读取所选原件，在本机保存摘要、识别结果和去重标识。',
                          )}{' '}
                        </small>
                        <button className="primary" disabled={blocked || !ids.length} onClick={sync}>
                          {tr('同步所选（')}
                          {ids.length}）
                        </button>
                      </>
                    ) : (
                      <>
                        <p>
                          {tr('暂无符合条件的学校来信。其他邮箱文件夹或更早的邮件可用 .eml 文件导入。')}
                        </p>
                        {action}
                      </>
                    )}
                  </>
                ) : (
                  !pending && (
                    <>
                      <p>
                        {tr('只读预览收件箱中近 90 天的学校来信。先查看主题和发件人，勾选后再同步。')}
                      </p>
                      {action}
                      <div className="mail-disconnect">
                        <small>
                          {tr('断开后')}
                          {account.remembered ? tr('会移除钥匙串中的授权码，') : ''}
                          {tr('已导入的记录仍保留。')}{' '}
                        </small>
                        <button className="link danger" disabled={blocked} onClick={disconnect}>
                          {tr('断开邮箱')}{' '}
                        </button>
                      </div>
                    </>
                  )
                )}
              </>
            )}
          </div>
        </Dialog>
      )}
    </>
  )
}
