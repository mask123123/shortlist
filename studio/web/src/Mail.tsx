'use client'
import { t as tr, locale, runSummary } from './i18n'
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  CalendarCheck2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileUp,
  History,
  Inbox,
  ListChecks,
  Mail,
  MailCheck,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  SunMedium,
  Trash2,
  Upload,
} from 'lucide-react'
import { accountHeaders, api, requireCurrent, type Account, message, school, type Task } from './client'
import { Banner, Dialog, Empty, Mark, Pane, type Shared } from './ui'
import { Schedule } from './Schedule'
import MailConnect, { standaloneMail } from './MailConnect'
import './mail.css'

const categories = {
  offer: '录取',
  rejection: '未录取',
  interview: '面试',
  materials: '补件',
  recommendation: '推荐信',
  receipt: '申请回执',
  other: '其他',
}
const draftActions = {
  offer: '核对录取条件与回复期限',
  rejection: '核对申请结果',
  interview: '确认面试安排',
  materials: '核对补件要求',
  recommendation: '跟进推荐信',
  receipt: '核对申请回执',
  other: '查看邮件',
}
const states = { new: '待核对', reviewed: '已核对', archived: '已归档' }
type State = keyof typeof states
type Letter = {
  id: number
  subject: string
  sender: string
  received_at: string | null
  summary: string
  application_id: number | null
  category: keyof typeof categories
  status: State
  task_title: string
  due_date: string | null
  task_id: number | null
  duplicate: boolean
}
type Draft = Pick<Letter, 'application_id' | 'task_title' | 'due_date'>
const tabs = [
  ['all', '全部邮件'],
  ['new', '待核对'],
  ['reviewed', '已核对'],
  ['archived', '已归档'],
] as const
const beijing = (dateOnly: boolean) =>
  new Intl.DateTimeFormat(locale(), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(dateOnly ? {} : ({ hour: '2-digit', minute: '2-digit' } as const)),
    timeZone: 'Asia/Shanghai',
    hourCycle: 'h23',
  })
function stamp(value: string | null, dateOnly = false) {
  return value ? beijing(dateOnly).format(new Date(value)) : tr('未注明时间')
}

function newestFirst(a: Letter, b: Letter) {
  const timeA = a.received_at ? Date.parse(a.received_at) : -Infinity
  const timeB = b.received_at ? Date.parse(b.received_at) : -Infinity
  return timeB - timeA || b.id - a.id
}

function useList<T>(path: string) {
  const [rows, setRows] = useState<T[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    api<T[]>(path)
      .then((data) => {
        if (live) setRows(data)
      })
      .catch((e) => {
        if (live) setError(message(e))
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [path, reload])
  return { rows, setRows, error, loading, retry: () => setReload((n) => n + 1) }
}

function Notice({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <div className="mail-notice" role="alert">
      <CircleAlert size={17} />
      <span>{error}</span>
      {retry && (
        <button type="button" className="link" onClick={retry}>
          {tr('重试')}{' '}
        </button>
      )}
    </div>
  )
}

async function importLetter(user: Account, file: File, signal: AbortSignal) {
  requireCurrent(user)
  if (!file.name.toLowerCase().endsWith('.eml') || file.size === 0)
    throw new Error(tr('请选择有效的 .eml 文件'))
  if (file.size > 5 * 1024 * 1024) throw new Error(tr('单封邮件不能超过 5 MB'))
  const response = await fetch('/api/v1/inbox/import', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { ...accountHeaders(), 'Content-Type': 'message/rfc822' },
    body: file,
    signal,
  })
  const result = await response.json().catch(() => null)
  signal.throwIfAborted()
  requireCurrent(user)
  if (response.status === 401) window.dispatchEvent(new Event('expired'))
  if (!response.ok || !result?.id) throw new Error(result?.detail || tr('导入失败，请检查文件后重试'))
  return result as Letter
}

function LetterDetail({
  data,
  notify,
  refresh,
  letter,
  update,
  remove,
  go,
  setBusy,
  busy,
}: Pick<Shared, 'data' | 'notify' | 'refresh' | 'go'> & {
  letter: Letter
  update: (letter: Letter) => void
  remove: () => void
  setBusy: (n: boolean) => void
  busy: boolean
}) {
  const [draft, setDraft] = useState<Draft>({
    task_title: letter.task_title,
    application_id: letter.application_id,
    due_date: letter.due_date,
  })
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const path = '/inbox/' + letter.id
  const task = data.tasks.find((t) => t.id === letter.task_id)
  const active = data.applications.find((a) => a.id === letter.application_id)
  const dirty = (Object.keys(draft) as (keyof Draft)[]).some((k) => draft[k] !== letter[k])
  // Localize only untouched automatic suggestions. A student's edited task and
  // the subject are never dictionary keys. Changing language alone never writes.
  const action = draftActions[letter.category]
  const suggestion = (action + ' · ' + letter.subject).slice(0, 500)
  const title =
    draft.task_title === suggestion
      ? (tr(action) + ' · ' + letter.subject).slice(0, 500)
      : draft.task_title
  const save = async () =>
    dirty || title !== letter.task_title
      ? api<Letter>(path, 'PATCH', { ...draft, task_title: title })
      : letter
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  function changeStatus(status: State) {
    void run(async () => {
      const saved = await api<Letter>(path, 'PATCH', { status })
      update(saved)
      notify(tr(states[status]))
    })
  }
  async function createTask() {
    const saved = await save()
    update(saved)
    const created = await api<Task>(path + '/task', 'POST')
    update({ ...saved, task_id: created.id, status: 'reviewed' })
    notify(tr('已创建任务，邮件已标为已核对'))
    await refresh()
  }
  return (
    <div className="mail-details">
      <div className="mail-heading">
        <div className="row wrap">
          <span className="mail-tag">{tr(categories[letter.category])}</span>
          <span className={'mail-status mail-' + letter.status}>{tr(states[letter.status])}</span>
        </div>
        <h3>{letter.subject}</h3>
        <p>{letter.sender}</p>
        <small>{stamp(letter.received_at)}</small>
      </div>
      <div className="mail-summary">
        <strong>
          <Mail size={18} /> {tr('邮件摘要')}{' '}
        </strong>
        <p>{letter.summary || tr('未识别到文本内容，请查看原件。')}</p>
      </div>
      {error && <Notice error={error} />}
      {letter.task_id !== null ? (
        <section className="mail-task">
          <h3>
            <CheckCircle2 size={19} /> {tr('已创建任务')}{' '}
          </h3>
          <strong>{task?.title || letter.task_title}</strong>
          <p>
            {task?.due_date || tr('未设置截止日期')}
            {task?.done ? ' ' + tr('· 已完成') : ''}
          </p>
          <div className="row wrap">
            {task && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api('/tasks/' + task.id, 'PATCH', { done: !task.done })
                    await refresh()
                    notify(task.done ? tr('已恢复待办') : tr('已完成任务'))
                  })
                }
              >
                {task.done ? <RefreshCw size={16} /> : <Check size={16} />}
                {task.done ? tr('恢复待办') : tr('标记完成')}
              </button>
            )}
            {active && (
              <button className="link" onClick={() => go('apps', active.slug)}>
                {tr('查看申请')} <ArrowRight size={15} />
              </button>
            )}
          </div>
        </section>
      ) : (
        <form
          className="mail-task"
          onSubmit={(event) => {
            event.preventDefault()
            void run(createTask)
          }}
        >
          <h3>
            <ListChecks size={19} /> {tr('任务草稿')}{' '}
          </h3>
          <p>{tr('请对照原件核对项目和截止时间。')}</p>
          <label>
            {tr('关联申请')}{' '}
            <select
              disabled={busy}
              value={draft.application_id ?? ''}
              onChange={(e) =>
                setDraft({ ...draft, application_id: e.target.value ? Number(e.target.value) : null })
              }
            >
              <option value="">{tr('暂不关联')}</option>
              {data.applications.map((a) => {
                const p = data.programs.find((p) => p.slug === a.slug)
                return (
                  <option value={a.id} key={a.id}>
                    {p ? school(p) + ' · ' + p.name : a.slug}
                  </option>
                )
              })}
            </select>
          </label>
          <label>
            {tr('任务名称')}{' '}
            <textarea
              disabled={busy}
              maxLength={500}
              rows={2}
              required
              value={title}
              onChange={(e) => setDraft({ ...draft, task_title: e.target.value })}
            />
          </label>
          <label>
            {tr('截止日期')}{' '}
            <input
              disabled={busy}
              type="date"
              value={draft.due_date ?? ''}
              onChange={(e) => setDraft({ ...draft, due_date: e.target.value || null })}
            />
          </label>
          <div className="mail-actions">
            <button
              type="button"
              className="secondary"
              disabled={busy || !dirty || !draft.task_title.trim()}
              onClick={() =>
                void run(async () => {
                  update(await save())
                  notify(tr('已保存任务草稿'))
                })
              }
            >
              {tr('保存草稿')}{' '}
            </button>
            <button type="submit" className="primary" disabled={busy || !draft.task_title.trim()}>
              {tr('创建任务')} <ChevronRight size={16} />
            </button>
          </div>
        </form>
      )}
      <div className="mail-controls">
        {letter.status !== 'archived' && (
          <button
            className="link"
            disabled={busy}
            onClick={() => changeStatus(letter.status === 'new' ? 'reviewed' : 'new')}
          >
            <MailCheck size={16} />
            {letter.status === 'new' ? tr('标为已核对') : tr('恢复待核对')}
          </button>
        )}
        <button
          className="link"
          disabled={busy}
          onClick={() => changeStatus(letter.status === 'archived' ? 'reviewed' : 'archived')}
        >
          {letter.status === 'archived' ? <ArchiveRestore size={16} /> : <Archive size={16} />}
          {letter.status === 'archived' ? tr('取消归档') : tr('归档')}
        </button>
        <button
          className="icon mail-remove"
          aria-label={tr('删除邮件记录')}
          title={tr('删除邮件记录')}
          disabled={busy}
          onClick={() => setConfirm(true)}
        >
          <Trash2 size={17} />
        </button>
      </div>
      {confirm && (
        <Dialog title={tr('删除邮件记录？')} onClose={() => setConfirm(false)}>
          <p>{tr('将移除本条摘要和任务草稿。已创建的任务会保留，原邮箱不受影响。')}</p>
          <div className="row wrap">
            <button className="secondary" disabled={busy} onClick={() => setConfirm(false)}>
              {tr('取消')}{' '}
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  setConfirm(false)
                  await api(path, 'DELETE')
                  remove()
                  notify(tr('已删除邮件记录'))
                })
              }
            >
              {tr('确认删除')}{' '}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}

export function InboxView({ data, notify, refresh, go }: Shared) {
  const { rows, setRows, error, loading, retry } = useList<Letter>('/inbox')
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState<State | 'all'>('all')
  const [selected, setSelected] = useState<number>(),
    [side, show] = useState(false),
    [closed, hide] = useState(false)
  const [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(''),
    [failures, setFailures] = useState<string[]>([])
  const [drag, setDrag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const transfer = useRef<AbortController | null>(null)
  useEffect(() => () => transfer.current?.abort(), [])
  const standalone = standaloneMail()
  const unreviewed = rows.filter((m) => m.status === 'new').length
  const results = rows.filter(
    (m) =>
      (filter === 'all' || m.status === filter) &&
      [m.subject, m.sender, m.summary, tr(categories[m.category])]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const current = results.find((m) => m.id === selected) || results[0]
  const blocked = busy || loading || !!error
  const open = (id: number) => {
    setSelected(id)
    show(true)
    hide(false)
  }
  const reset = () => {
    setFilter('all')
    setQuery('')
  }
  function update(row: Letter) {
    setRows((list) => list.map((m) => (m.id === row.id ? row : m)))
    if (filter !== 'all' && filter !== row.status) setFilter('all')
    setSelected(row.id)
  }
  async function importFiles(files: File[]) {
    if (blocked || !files.length) return
    if (files.length > 20) {
      setFailures([tr('每次最多导入 20 封邮件，请分批选择。')])
      return
    }
    const controller = new AbortController()
    transfer.current = controller
    setBusy(true)
    setFailures([])
    const imported = new Map<number, Letter>(),
      failed: string[] = []
    let added = 0
    try {
      for (const [i, file] of files.entries()) {
        if (controller.signal.aborted) return
        setProgress(tr('正在解析') + ' ' + (i + 1) + ' / ' + files.length)
        try {
          const row = await importLetter(data.user, file, controller.signal)
          imported.set(row.id, row)
          if (!row.duplicate) added++
        } catch (e) {
          if (controller.signal.aborted) return
          failed.push(file.name + ' · ' + message(e))
        }
      }
      if (imported.size) {
        const items = [...imported.values()].sort(newestFirst)
        setRows((list) => [...items, ...list.filter((row) => !imported.has(row.id))].sort(newestFirst))
        reset()
        open(items[0].id)
        const repeated = files.length - failed.length - added
        notify(
          tr('新增 {count} 封邮件', { count: added }) +
            (repeated ? tr('，跳过 {count} 封重复邮件', { count: repeated }) : ''),
        )
      }
      setFailures(failed)
    } finally {
      transfer.current = null
      setBusy(false)
      setProgress('')
    }
  }
  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(event.target.files || [])
    event.target.value = ''
    void importFiles(list)
  }
  const drop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    setDrag(false)
    void importFiles(Array.from(event.dataTransfer.files))
  }
  return (
    <>
      <section className="center mail-center">
        <Banner
          title={tr('收件箱')}
          sub={
            rows.length
              ? tr('{pending} 封待核对，共 {count} 封邮件', { pending: unreviewed, count: rows.length })
              : tr('从学校来信中整理申请待办')
          }
        />
        {standalone && (
          <MailConnect
            key={data.user.id}
            user={data.user}
            disabled={blocked}
            onSync={() => {
              reset()
              setSelected(undefined)
              setFailures([])
              hide(false)
              show(false)
              retry()
            }}
            notify={notify}
          />
        )}
        <div className="mail-toolbar">
          <div className="mail-tabs" aria-label={tr('筛选邮件')}>
            {tabs.map(([id, label]) => (
              <button
                key={id}
                aria-pressed={filter === id}
                disabled={busy}
                onClick={() => {
                  setFilter(id)
                  setSelected(undefined)
                  hide(false)
                  show(false)
                }}
              >
                {tr(label)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={standalone ? 'secondary' : 'primary'}
            disabled={blocked}
            onClick={() => input.current?.click()}
          >
            <Upload size={17} />
            {tr('导入邮件')}{' '}
          </button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept=".eml,message/rfc822"
            aria-label={tr('选择 .eml 邮件')}
            disabled={blocked}
            onChange={choose}
          />
        </div>
        {error && <Notice error={error} retry={retry} />}
        {failures.map((failure, i) => (
          <Notice key={i} error={failure} />
        ))}
        <div role="status" className="mail-progress">
          {loading ? tr('正在读取邮件…') : progress}
        </div>
        {!loading && !error && (
          <>
            <div
              className={'mail-drop' + (drag ? ' mail-drag' : '') + (!rows.length ? ' mail-unused' : '')}
              onDragOver={(e) => {
                e.preventDefault()
                if (!busy) setDrag(true)
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={drop}
            >
              <button disabled={busy} onClick={() => input.current?.click()}>
                <span className="mail-square">
                  <FileUp size={24} />
                </span>
                <span>
                  <strong>{rows.length ? tr('拖放或选择 .eml 文件') : tr('把学校邮件拖到这里')}</strong>
                  <small>{tr('仅支持 .eml，每封不超过 5 MB')}</small>
                </span>
              </button>
              <p>
                {tr(
                  '选中的原件会发往当前应用服务解析。仅保存摘要、识别结果和去重标识，原件和附件不留存。',
                )}
              </p>
            </div>
            {typeof window !== 'undefined' &&
              window.location.port === '18379' &&
              ['127.0.0.1', 'localhost'].includes(window.location.hostname) && (
                <details style={{ marginTop: 14, fontSize: 13 }}>
                  <summary style={{ cursor: 'pointer', color: 'var(--blue)' }}>
                    {tr('从 163 或 QQ 邮箱只读导入')}{' '}
                  </summary>
                  <p>{tr('在部署此工作台的电脑上，进入项目根目录。在终端先预览符合条件的邮件数量。')}</p>
                  <code
                    style={{
                      display: 'block',
                      padding: 12,
                      borderRadius: 9,
                      background: 'var(--panel2)',
                      wordBreak: 'break-word',
                    }}
                  >
                    server/.venv/bin/python server/mail_sync.py --provider 163 --sender-domain hku.hk
                    --days 7 --limit 10 --preview
                  </code>
                  <p>
                    {tr(
                      '按需将 163 换成 qq，将 hku.hk 换成学校的发件域。去掉 --preview 重新运行，确认数量后输入 IMPORT，再登录本机账号。导入后重新进入收件箱查看。',
                    )}{' '}
                  </p>
                  <p>
                    {tr(
                      '只在本机终端输入邮箱客户端授权码。脚本不保存授权码，也不会发送邮件或标记已读。',
                    )}
                  </p>
                </details>
              )}
            {!!rows.length && (
              <>
                <label className="mail-search">
                  <Search size={17} />
                  <input
                    type="search"
                    value={query}
                    placeholder={tr('搜索主题、发件人或摘要')}
                    aria-label={tr('搜索邮件')}
                    disabled={busy}
                    onChange={(e) => {
                      setQuery(e.target.value)
                      show(false)
                      hide(false)
                    }}
                  />
                </label>
                {results.map((row) => {
                  const p = data.programs.find(
                    (p) => p.application_id !== null && p.application_id === row.application_id,
                  )
                  return (
                    <button
                      className="mail-list-item"
                      key={row.id}
                      type="button"
                      aria-pressed={!closed && row.id === current?.id}
                      disabled={busy}
                      onClick={() => open(row.id)}
                    >
                      {p ? (
                        <Mark p={p} />
                      ) : (
                        <span className="mail-square">
                          <Mail size={22} />
                        </span>
                      )}
                      <span className="mail-list-text">
                        <strong>{row.subject}</strong>
                        <small>
                          {p ? school(p) : row.sender} · {tr(categories[row.category])}
                        </small>
                      </span>
                      <span className="mail-end">
                        <span className={'mail-status mail-' + row.status}>
                          {tr(states[row.status])}
                        </span>
                        <small>{row.received_at ? stamp(row.received_at, true) : ''}</small>
                      </span>
                    </button>
                  )
                })}
                {!results.length && (
                  <Empty title={tr('没有符合条件的邮件')}>
                    <button className="link" onClick={reset}>
                      {tr('查看全部邮件')}{' '}
                    </button>
                  </Empty>
                )}
              </>
            )}
          </>
        )}
      </section>
      {!closed && (
        <Pane
          title={current ? tr('邮件详情') : tr('邮件导入说明')}
          open={side}
          onClose={() => {
            if (!busy) {
              hide(true)
              show(false)
            }
          }}
        >
          {current ? (
            <LetterDetail
              key={current.id}
              {...{ data, notify, go, refresh, busy, setBusy, update }}
              letter={current}
              remove={() => {
                setRows((list) => list.filter((m) => m.id !== current.id))
                setSelected(undefined)
                show(false)
              }}
            />
          ) : (
            <div className="mail-details">
              <div className="mail-feature">
                <span className="mail-square">
                  <Inbox />
                </span>
                <h3>{tr('从来信到待办')}</h3>
              </div>
              <Steps
                items={[
                  standalone
                    ? tr('配置邮箱并勾选学校来信，或导入 .eml 原件。')
                    : tr('在邮箱中下载邮件原件，保存为 .eml 文件。'),
                  tr('导入后核对学校、申请项目和日期。'),
                  tr('确认创建任务，有截止日的任务会出现在日历中。'),
                ]}
              />
              <Safety>
                {standalone
                  ? tr('授权后只读预览学校来信，仅同步勾选的邮件。不会回复、标记已读或改变申请状态。')
                  : tr('只读取你选择的邮件。不会登录邮箱、发送回复或改变申请状态。')}
              </Safety>
            </div>
          )}
        </Pane>
      )}
    </>
  )
}

function Steps({ items }: { items: string[] }) {
  return (
    <ol className="mail-steps">
      {items.map((text, i) => (
        <li key={i}>
          <span>{i + 1}</span>
          {text}
        </li>
      ))}
    </ol>
  )
}
function Safety({ children }: { children: ReactNode }) {
  return (
    <div className="mail-safety">
      <h3>
        <ShieldCheck size={19} /> {tr('操作权限')}{' '}
      </h3>
      <p>{children}</p>
    </div>
  )
}

const tools = {
  briefing: {
    title: '今日简报',
    button: '生成今日简报',
    Icon: SunMedium,
    description: '汇总逾期事项、近七天安排和待核对邮件',
    steps: [
      '整理未完成的逾期事项。',
      '列出含今天在内的七天安排，最多显示 50 条。',
      '统计尚未核对的邮件。',
    ],
    permissions: '只读取当前账号的安排和邮件状态，保留本次简报。',
  },
  favorite_deadlines: {
    title: '收藏项目截止提醒',
    button: '生成截止任务',
    Icon: CalendarCheck2,
    description: '为未递交的收藏项目生成下一轮截止任务',
    steps: [
      '筛选已收藏且有核实期限的项目。',
      '跳过已递交项目和已生成的同一截止提醒。',
      '将新任务加入日历，保留项目官网链接。',
    ],
    permissions: '只在当前账号内创建任务。不会登录网申系统、修改申请或发出邮件。',
  },
} as const
type Action = keyof typeof tools
type Run = {
  id: number
  action: Action
  created_at: string
  summary: string
  items: string[]
  created_count: number
}
const actions = Object.keys(tools) as Action[]

export function Automation({ data, go, notify, refresh }: Shared) {
  const { rows, setRows, error, loading, retry } = useList<Run>('/automations/runs')
  const [action, setAction] = useState<Action>('briefing'),
    [history, past] = useState(false)
  const [selected, setSelected] = useState<number>(),
    [side, show] = useState(false),
    [closed, hide] = useState(false)
  const [working, setWorking] = useState<Action>(),
    [issue, setIssue] = useState('')
  const current = history
    ? rows.find((r) => r.id === selected) || rows[0]
    : rows.find((r) => r.action === action)
  const chosen = history && current ? current.action : action
  const tool = tools[chosen]
  const favorites = data.programs.filter((p) => p.favorite)
  const deadlines = favorites.filter((p) => p.next_deadline).length
  const open = (key: Action, id?: number) => {
    setAction(key)
    setSelected(id)
    show(true)
    hide(false)
  }
  async function execute(key: Action) {
    if (working || loading) return
    setIssue('')
    setWorking(key)
    try {
      const result = await api<Run>('/automations/run', 'POST', { action: key })
      setRows((previous) => [result, ...previous])
      open(key, result.id)
      notify(key === 'briefing' ? tr('今日简报已生成') : runSummary(result.summary))
      if (result.created_count) await refresh()
    } catch (e) {
      setIssue(message(e))
    } finally {
      setWorking(undefined)
    }
  }
  const disabled = !!working || loading || !!error
  return (
    <>
      <section className="center mail-center">
        <Banner title={tr('自动化中心')} sub={tr('手动运行任务，或设置每日计划')} />
        <div className="mail-toolbar">
          <div className="mail-tabs" aria-label={tr('自动化视图')}>
            {[tr('我的任务'), tr('运行记录')].map((text, i) => (
              <button
                type="button"
                key={text}
                aria-pressed={history === !!i}
                disabled={!!working}
                onClick={() => {
                  past(!!i)
                  show(false)
                  hide(false)
                  setSelected(undefined)
                }}
              >
                {text}
              </button>
            ))}
          </div>
          <span className="mail-clock">
            <Clock3 size={16} /> {tr('香港时间')}{' '}
          </span>
        </div>
        {error && <Notice error={error} retry={retry} />}
        {issue && <Notice error={issue} />}
        {loading && (
          <p role="status" className="mail-progress">
            {tr('正在读取运行记录…')}{' '}
          </p>
        )}
        {!history ? (
          <div>
            <div className="mail-highlight">
              <span className="mail-square mail-sun">
                <SunMedium />
              </span>
              <span className="mail-list-text">
                <strong>{tr('今天有哪些事要处理？')}</strong>
                <small>{tr('查看逾期事项和未来七天的安排')}</small>
              </span>
              <button
                type="button"
                className="primary"
                disabled={disabled}
                onClick={() => void execute('briefing')}
              >
                <Play size={16} />
                {working === 'briefing' ? tr('正在生成…') : tr('生成今日简报')}
              </button>
            </div>
            <h2 className="mail-section-title">{tr('我的任务')}</h2>
            {actions.map((key) => {
              const item = tools[key],
                latest = rows.find((r) => r.action === key)
              return (
                <div className="mail-auto-row" data-active={key === action && !closed} key={key}>
                  <button className="mail-auto-main" disabled={!!working} onClick={() => open(key)}>
                    <span className={'mail-square mail-' + key}>
                      <item.Icon size={22} />
                    </span>
                    <span className="mail-list-text">
                      <strong>{tr(item.title)}</strong>
                      <span>{tr(item.description)}</span>
                      <small>
                        {latest ? tr('上次运行') + ' ' + stamp(latest.created_at) : tr('尚未运行')}
                      </small>
                    </span>
                    <ChevronRight size={17} />
                  </button>
                  <button className="secondary" disabled={disabled} onClick={() => void execute(key)}>
                    {working === key
                      ? tr('运行中…')
                      : key === 'briefing'
                        ? tr('立即运行')
                        : tr(item.button)}
                  </button>
                </div>
              )
            })}
            <Schedule notify={notify} refresh={refresh} reloadRuns={retry} disabled={!!working} />
            <div className="mail-footnote">
              <span>
                {tr('已收藏')} {favorites.length} {tr('个项目，其中')} {deadlines}{' '}
                {tr('个有下一轮截止日期。')}{' '}
              </span>
              <button className="link" onClick={() => go(favorites.length ? 'favorites' : 'explore')}>
                {favorites.length ? tr('查看收藏') : tr('去选校')} <ArrowRight size={15} />
              </button>
            </div>
          </div>
        ) : (
          <>
            {!loading && !error && !rows.length && (
              <Empty title={tr('还没有运行记录')}>
                <button className="link" onClick={() => past(false)}>
                  {tr('去运行任务')}{' '}
                </button>
              </Empty>
            )}
            {rows.map((row) => {
              const item = tools[row.action]
              return (
                <button
                  className="mail-list-item mail-history"
                  type="button"
                  key={row.id}
                  aria-pressed={!closed && current?.id === row.id}
                  disabled={!!working}
                  onClick={() => open(row.action, row.id)}
                >
                  <span className={'mail-square mail-' + row.action}>
                    <item.Icon size={22} />
                  </span>
                  <span className="mail-list-text">
                    <strong>{tr(item.title)}</strong>
                    <span>{runSummary(row.summary)}</span>
                    <small>
                      <History size={13} /> {stamp(row.created_at)}
                    </small>
                  </span>
                  <ChevronRight size={17} />
                </button>
              )
            })}
          </>
        )}
      </section>
      {!closed && (
        <Pane
          title={history ? tr('运行详情') : tr('任务详情')}
          open={side}
          onClose={() => {
            hide(true)
            show(false)
          }}
        >
          <div className="mail-details">
            <div className="mail-feature">
              <span className={'mail-square mail-' + chosen}>
                <tool.Icon size={24} />
              </span>
              <div>
                <h3>{tr(tool.title)}</h3>
                <p>{tr('支持手动运行和每日计划')}</p>
              </div>
            </div>
            {current ? (
              <section className="mail-run" key={current.id}>
                <h3>
                  <CheckCircle2 size={18} />
                  {history ? tr('本次运行') : tr('最近运行')}
                </h3>
                <small>{stamp(current.created_at)}</small>
                <p>{runSummary(current.summary)}</p>
                {current.items.length > 0 ? (
                  <ul>
                    {current.items.map((entry, i) => (
                      <li key={i}>{entry}</li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    {chosen === 'briefing'
                      ? tr('运行时没有逾期或七天内到期的待办。')
                      : tr('本次没有符合条件的新截止任务。')}
                  </p>
                )}
                <button className="link" onClick={() => go('calendar')}>
                  <CalendarDays size={16} />
                  {tr('查看日历')} <ArrowRight size={15} />
                </button>
              </section>
            ) : (
              <Steps items={tool.steps.map((s) => tr(s))} />
            )}
            <button
              className="primary mail-execute"
              disabled={disabled}
              onClick={() => void execute(chosen)}
            >
              <Play size={16} />
              {working === chosen ? tr('运行中…') : current ? tr('再次运行') : tr('运行此任务')}
            </button>
            {issue && <Notice error={issue} />}
            <Safety>{tr(tool.permissions)}</Safety>
          </div>
        </Pane>
      )}
    </>
  )
}
