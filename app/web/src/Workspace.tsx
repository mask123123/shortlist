'use client'
import { t as tr, locale, isEnglish } from './i18n'
import { CoachButton } from './Coaching'
import DateReview from './DateReview'
import { useEffect, useState } from 'react'
import {
  Bookmark,
  Check,
  CalendarDays,
  ChevronRight,
  ChevronLeft,
  Folder,
  FileText,
  Download,
  Circle,
  CircleCheck,
  Trash2,
  Plus,
  Sparkles,
  Search,
  Upload,
  ScrollText,
  Files,
  GraduationCap,
  ListChecks,
  PenLine,
  Bell,
} from 'lucide-react'
import { Action, Banner, Dialog, Empty, Mark, Pane, Shared, LinkOut } from './ui'
import {
  api,
  Application,
  Task,
  Material,
  school,
  programTitle,
  download,
  saveFile,
  stages,
  message,
  localDate,
} from './client'
import { DocumentOptions, FilingActions, OfferLetters } from './FilingPanels'
import { IgnoredMaterial, inspectFile, typeLabel } from './filing'
import { current } from './client'
import Backup from './Backup'
import Tracker from './tracker/Tracker'
type Event = {
  date: string
  needs_review?: boolean
  time?: string
  title: string
  kind: string
  application_id?: number
  id: number
  done: boolean
}
type Offer = {
  id: number
  application_id: number
  kind: string
  status: string
  deadline: string | null
  deposit?: number
  currency?: string
  conditions: string
  notes: string
}
export function useRecords<T>(path: string, ctx: Shared) {
  const [rows, set] = useState<T[]>([])
  const [loading, pending] = useState(true)
  const [error, fail] = useState('')
  useEffect(() => {
    let active = true
    pending(true)
    fail('')
    api<T[]>(path)
      .then((v) => {
        if (active) set(v)
      })
      .catch((e) => {
        if (active) fail(message(e))
      })
      .finally(() => {
        if (active) pending(false)
      })
    return () => {
      active = false
    }
  }, [ctx.data, path])
  return { rows, loading, error }
}
function applicationLabel(ctx: Shared, id?: number | null) {
  const a = ctx.data.applications.find((row) => row.id === id)
  const p = ctx.data.programs.find((row) => row.slug === a?.slug)
  if (p) return programTitle(p)
  return [a?.school_name, a?.program_name].filter(Boolean).join(' · ') || tr('个人待办')
}
export function TaskDialog({
  ctx,
  app,
  date,
  task,
  close,
}: {
  ctx: Shared
  app?: Application
  date?: string
  task?: Task
  close: () => void
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [confirmed, confirmDate] = useState(false)
  const review = !!task?.needs_review
  const original = [task?.original_due_date, task?.original_due_time].filter(Boolean).join(' ')
  return (
    <Dialog title={task ? tr('编辑待办') : tr('新建待办')} onClose={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const body = Object.fromEntries(new FormData(e.currentTarget))
          setBusy(true)
          try {
            await api(task ? '/tasks/' + task.id : '/tasks', task ? 'PATCH' : 'POST', {
              title: body.title,
              application_id: Number(body.application_id) || null,
              ...(!review || confirmed
                ? {
                    due_date: body.due_date || null,
                    due_time: body.due_time || null,
                    ...(review ? { confirm_deadline: true } : {}),
                  }
                : {}),
            })
            await ctx.refresh()
            close()
            ctx.notify(tr('待办已保存'))
          } catch (e) {
            setError(message(e))
          } finally {
            setBusy(false)
          }
        }}
      >
        <label>
          {tr('待办事项')}{' '}
          <input
            name="title"
            autoFocus
            required
            maxLength={500}
            placeholder={tr('例如：核对两封推荐信')}
            defaultValue={task?.title}
          />
        </label>
        <label>
          {tr('关联申请')}{' '}
          <select name="application_id" defaultValue={task?.application_id || app?.id || ''}>
            <option value="">{tr('个人待办')}</option>
            {ctx.data.applications.map((a) => (
              <option key={a.id} value={a.id}>
                {applicationLabel(ctx, a.id)}
                {a.program_name ? '' : ' · ' + a.slug}
              </option>
            ))}
          </select>
        </label>
        {review && (
          <DateReview
            original={original}
            reason={task.review_reason}
            href={ctx.data.programs.find((p) => p.slug === task.program_slug)?.url}
            checked={confirmed}
            onChange={confirmDate}
          />
        )}
        {(!review || confirmed) && (
          <div className="pair">
            <label>
              {tr('截止日期')}{' '}
              <input
                name="due_date"
                type="date"
                required={review}
                defaultValue={review ? task.original_due_date : task?.due_date || date}
              />
            </label>
            <label>
              {tr('北京时间')}{' '}
              <input
                name="due_time"
                type="time"
                defaultValue={(review ? task.original_due_time : task?.due_time) || ''}
              />
            </label>
          </div>
        )}
        {error && <p className="error">{error}</p>}
        <div className="row between">
          {task && (
            <Action
              className="danger link"
              notify={ctx.notify}
              run={async () => {
                if (confirm(tr('删除这条待办？'))) {
                  await api('/tasks/' + task.id, 'DELETE')
                  await ctx.refresh()
                  close()
                }
              }}
            >
              <Trash2 />
              {tr('删除')}{' '}
            </Action>
          )}
          <button className="primary" disabled={busy}>
            {tr('保存待办')}{' '}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
function TaskList({ ctx, tasks }: { ctx: Shared; tasks: Task[] }) {
  const [editing, set] = useState<Task>()
  return (
    <>
      {tasks.map((t) => (
        <div key={t.id} className="task row">
          <Action
            className={'icon ' + (t.done ? 'pass' : '')}
            notify={ctx.notify}
            run={async () => {
              await api('/tasks/' + t.id, 'PATCH', { done: !t.done })
              await ctx.refresh()
            }}
          >
            {t.done ? <CircleCheck /> : <Circle />}
            <span className="sr">
              {t.done ? tr('重新打开') : tr('完成')}
              {t.title}
            </span>
          </Action>
          <button className="grow left" onClick={() => set(t)}>
            <strong style={{ textDecoration: t.done ? 'line-through' : undefined }}>{t.title}</strong>
            {t.needs_review ? (
              <small className="warning">
                {tr('日期待复核 · 原定')} {t.original_due_date} {t.original_due_time}
                {t.review_reason && <small>{t.review_reason}</small>}
              </small>
            ) : (
              <small className={!t.done && t.due_date && t.due_date < localDate() ? 'warning' : ''}>
                {t.due_date || tr('未设日期')} {t.due_time} · {applicationLabel(ctx, t.application_id)}
              </small>
            )}
          </button>
          <button
            className="icon task-edit"
            onClick={() => set(t)}
            aria-label={(isEnglish() ? 'Edit task: ' : '编辑待办 ') + t.title}
          >
            <PenLine size={15} />
          </button>
        </div>
      ))}
      {editing && <TaskDialog ctx={ctx} task={editing} close={() => set(undefined)} />}
    </>
  )
}
export function Home(ctx: Shared) {
  const { data, go } = ctx,
    [newTask, set] = useState(false),
    [done, toggle] = useState(false),
    [open, show] = useState(false)
  const pending = data.tasks
    .filter((t) => !t.done)
    .sort((a, b) => (a.due_date || 'z').localeCompare(b.due_date || 'z'))
  const { rows, error, loading } = useRecords<Event>('/calendar?start=' + localDate(), ctx)
  const upcoming = rows.filter((e) => !e.done && !e.needs_review)
  const deadlines = upcoming.filter((e) => e.kind !== 'task')
  const next = !error && !loading ? deadlines[0] : undefined
  const target = next && data.applications.find((a) => a.id === next.application_id)
  const program = target && data.programs.find((p) => p.slug === target.slug)
  const nextAction =
    next?.kind === 'offer'
      ? tr('录取回复')
      : next?.kind === 'recommender'
        ? tr('推荐信')
        : tr('申请截止')
  const time = new Date().getHours()
  const greeting =
    time < 6
      ? tr('夜深了')
      : time < 11
        ? tr('早上好')
        : time < 14
          ? tr('中午好')
          : time < 18
            ? tr('下午好')
            : tr('晚上好')
  const saved = data.programs.filter((p) => p.favorite)
  const overdue = pending.filter((t) => t.due_date && t.due_date <= localDate()).length
  const summaries = [
    [tr('我的申请'), data.applications.length, 'apps', Files],
    [tr('已收藏'), saved.length, 'favorites', Bookmark],
    [tr('待处理'), pending.length, 'pending', ListChecks],
    [
      tr('已录取'),
      data.applications.filter((a) => a.status === 'offer' || a.decision_status === 'offer').length,
      'offers',
      GraduationCap,
    ],
  ] as const
  const copy = (zh: string, en: string) => (isEnglish() ? en : zh)
  return (
    <section className="center dashboard">
      <div className="home-body">
        <header className="home-intro">
          <div className="greeting">
            <h1>
              {greeting +
                (isEnglish() ? ', ' : '，') +
                (data.profile.name || data.user.name || tr('同学'))}
            </h1>
            <p>{new Date().toLocaleDateString(locale(), { dateStyle: 'full' })}</p>
            {next && target && (
              <button
                className="next-deadline"
                onClick={() => go('apps', target.slug)}
                title={[next.date, next.time, nextAction, applicationLabel(ctx, target.id)]
                  .filter(Boolean)
                  .join(' · ')}
              >
                <CalendarDays size={15} />
                <time dateTime={next.date}>
                  {new Date(next.date + 'T12:00:00').toLocaleDateString(locale(), {
                    month: 'short',
                    day: 'numeric',
                    ...(next.date.slice(0, 4) !== localDate().slice(0, 4) ? { year: 'numeric' } : {}),
                  })}
                </time>
                <span>
                  {nextAction} · {program ? school(program) : target.school_name}
                </span>
                <ChevronRight size={14} />
              </button>
            )}
          </div>
          <button className="brief-link" onClick={() => show(true)}>
            <ScrollText size={16} />
            {tr('申请简报')}
            <ChevronRight size={14} />
          </button>
        </header>
        <div className="summary">
          {summaries.map(([label, n, s, Icon]) => (
            <button
              key={s}
              onClick={() => {
                if (s !== 'pending') {
                  go(s)
                  return
                }
                const heading = document.getElementById('task-heading')
                heading?.scrollIntoView({ block: 'start' })
                heading?.focus({ preventScroll: true })
              }}
            >
              <span className={'summary-glyph ' + s}>
                <Icon size={21} />
              </span>
              <span className="summary-value">
                <span>{label}</span>
                <b>{n}</b>
              </span>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
        <div className="home-columns">
          <div className="agenda">
            <section>
              <div className="row between section-title">
                <h2 id="task-heading" tabIndex={-1}>
                  {tr('我的待办')}
                </h2>
                <button className="add-task" onClick={() => set(true)}>
                  <Plus size={16} />
                  {tr('新建待办')}
                </button>
              </div>
              {!pending.length && (
                <div className="home-empty">
                  <CircleCheck size={21} />
                  <span>{tr('没有未完成的待办')}</span>
                  <button onClick={() => go('explore')} className="link">
                    {tr('查看选校建议')}
                    <ChevronRight />
                  </button>
                </div>
              )}
              <TaskList ctx={ctx} tasks={pending} />
              {done && <TaskList ctx={ctx} tasks={data.tasks.filter((task) => task.done)} />}
              <div className="row between wrap task-actions">
                {data.tasks.length > pending.length && (
                  <button
                    className="completed-toggle"
                    aria-expanded={done}
                    onClick={() => toggle(!done)}
                  >
                    <ChevronRight size={14} />
                    {done ? tr('收起') : tr('查看')}
                    {isEnglish() ? ' completed (' : tr('已完成 (')}
                    {data.tasks.length - pending.length})
                  </button>
                )}
                {pending.length > 0 && (
                  <div className="row wrap coach-links">
                    <CoachButton
                      assistant="planner"
                      text={pending.map((task) => (task.due_date || '') + ' ' + task.title).join('\n')}
                    />
                  </div>
                )}
              </div>
            </section>
            <section className="home-events">
              <div className="row between section-title">
                <h2>{copy('近期截止', 'Upcoming deadlines')}</h2>
                <button className="link" onClick={() => go('calendar')}>
                  {tr('查看日历')}
                  <ChevronRight />
                </button>
              </div>
              {error && <p role="alert">{error}</p>}
              {deadlines.slice(0, 5).map((event) => (
                <EventRow key={event.kind + event.id} ctx={ctx} event={event} home />
              ))}
              {!deadlines.length && !error && !loading && (
                <div className="home-empty">
                  <CalendarDays size={21} />
                  <span>
                    {copy(
                      '暂无申请、推荐信或录取回复截止日。',
                      'No upcoming application, reference or offer deadlines.',
                    )}
                  </span>
                </div>
              )}
            </section>
          </div>
          <aside className="recent-apps">
            <div className="row between section-title">
              <h2>{tr('继续申请')}</h2>
              {!!data.applications.length && (
                <button className="link" onClick={() => go('apps')}>
                  {copy('查看全部', 'View all')}
                  <ChevronRight />
                </button>
              )}
            </div>
            {data.applications.slice(0, 4).map((a) => {
              const p = data.programs.find((r) => r.slug === a.slug)
              const offer = a.status === 'offer' || a.decision_status === 'offer'
              return (
                <button key={a.id} className="recent-entry" onClick={() => go('apps', a.slug)}>
                  {p ? <Mark p={p} /> : <Files size={20} />}
                  <span className="grow">
                    <strong>{p ? school(p) : a.school_name}</strong>
                    <small title={p?.name || a.program_name || ''}>{p?.name || a.program_name}</small>
                  </span>
                  <span className={'recent-status ' + (offer ? 'admit' : a.status)}>
                    {tr(stages[offer ? 'offer' : a.status] || a.status)}
                  </span>
                </button>
              )
            })}
            {!data.applications.length && (
              <div className="start-apps">
                <GraduationCap size={28} />
                <p>{tr('从收藏或项目详情中加入第一份申请。')}</p>
                <button className="secondary" onClick={() => go('explore')}>
                  {tr('选校中心')}
                  <ChevronRight />
                </button>
              </div>
            )}
            <h3>{tr('快捷操作')}</h3>
            <div className="home-actions">
              <button onClick={ctx.edit}>
                <PenLine />
                {tr('更新档案')}
              </button>
              <button onClick={() => go('docs')}>
                <Folder />
                {tr('查看材料')}
              </button>
              <button onClick={() => go('writer')}>
                <FileText />
                {tr('写文书')}
              </button>
            </div>
          </aside>
        </div>
      </div>
      {newTask && <TaskDialog ctx={ctx} close={() => set(false)} />}
      {open && (
        <Dialog title={tr('申请简报')} onClose={() => show(false)}>
          <div className="daily-brief">
            <h3>{tr('本日提醒')}</h3>
            <p>
              {overdue} {tr('项待办在今天或更早到期。')}
            </p>
            {error ? (
              <p role="alert">{error}</p>
            ) : (
              !loading && (
                <p>
                  {upcoming.length
                    ? tr('下一项日程在') + ' ' + upcoming[0].date + (isEnglish() ? '.' : '。')
                    : tr('你的日历暂时是空的。')}
                </p>
              )
            )}
            <button onClick={() => go('auto')} className="link">
              {tr('运行简报')}
              <ChevronRight />
            </button>
            {pending.length > 0 && (
              <>
                <h3>{tr('我的待办')}</h3>
                <TaskList ctx={ctx} tasks={pending.slice(0, 4)} />
              </>
            )}
          </div>
        </Dialog>
      )}
    </section>
  )
}
function EventRow({ ctx, event, home = false }: { ctx: Shared; event: Event; home?: boolean }) {
  const a = ctx.data.applications.find((a) => a.id === event.application_id)
  const labels: Record<string, string> = {
    task: tr('待办'),
    application: tr('申请截止'),
    recommender: tr('推荐信'),
    offer: tr('录取回复'),
  }
  const [edit, set] = useState(false)
  return (
    <>
      <button
        className="list-entry row"
        onClick={() => (event.kind === 'task' ? set(true) : a ? ctx.go('apps', a.slug) : ctx.go('home'))}
      >
        {home ? (
          <span className="home-date">
            <span>
              {new Date(event.date + 'T12:00:00').toLocaleDateString(locale(), { month: 'short' })}
            </span>
            <b>{event.date.slice(8)}</b>
          </span>
        ) : (
          <span className="date-tile">
            {event.date.slice(5).replace('-', ' / ')}
            <small>{event.time || labels[event.kind]}</small>
          </span>
        )}
        <span className="grow">
          {event.kind === 'application' ? applicationLabel(ctx, a?.id) : event.title}
          <small>
            {home && event.time && event.time + ' · '}
            {labels[event.kind]} · {event.done ? tr('已完成') : tr('待跟进')}
            {home &&
              event.application_id &&
              event.kind !== 'application' &&
              ' · ' + applicationLabel(ctx, event.application_id)}
          </small>
        </span>
        <ChevronRight />
      </button>
      {edit && (
        <TaskDialog
          task={ctx.data.tasks.find((t) => t.id === event.id)}
          ctx={ctx}
          close={() => set(false)}
        />
      )}
    </>
  )
}
export function Calendar(ctx: Shared) {
  const [date, setDate] = useState(localDate()),
    [create, setCreate] = useState(false)
  const d = new Date(date + 'T12:00:00'),
    y = d.getFullYear(),
    m = d.getMonth()
  const jump = (i: number) => setDate(localDate(new Date(y, m + i, 1)))
  const { rows, error } = useRecords<Event>('/calendar', ctx)
  const reviewTasks = ctx.data.tasks.filter((task) => task.needs_review)
  const reviewApps = ctx.data.applications.filter((app) => app.needs_review)
  const reviews = reviewApps.length + reviewTasks.length
  const month = rows.filter((r) => r.date.startsWith(date.slice(0, 7)))
  const first = (new Date(y, m, 1).getDay() + 6) % 7
  const [whole, all] = useState(true)
  return (
    <section className="center">
      <Banner title={tr('日历')} sub={tr('日程按北京时间显示')} />
      {reviews > 0 && (
        <details className="review-queue" open>
          <summary>
            {tr('日期待复核 ·')} {reviews} {tr('项')}
          </summary>
          <p>
            {tr(
              '这里列出所有月份的待复核记录。已失效的官网日期暂停提醒，来源不明的旧日期保留在日历中。',
            )}
          </p>
          <TaskList ctx={ctx} tasks={reviewTasks} />
          {reviewApps.map((a) => (
            <button key={a.id} className="list-entry row" onClick={() => ctx.go('apps', a.slug)}>
              <span className="grow">
                {applicationLabel(ctx, a.id)}
                <small className="warning">
                  {tr('申请跟进 · 原定')} {a.original_deadline}
                </small>
                <small>{a.review_reason && tr(a.review_reason)}</small>
              </span>
              <ChevronRight />
            </button>
          ))}
        </details>
      )}
      <div className="row between">
        <div className="row">
          <button aria-label={tr('上个月')} className="icon" onClick={() => jump(-1)}>
            <ChevronLeft />
          </button>
          <h2>{new Date(y, m, 1).toLocaleDateString(locale(), { month: 'long', year: 'numeric' })}</h2>
          <button aria-label={tr('下个月')} className="icon" onClick={() => jump(1)}>
            <ChevronRight />
          </button>
        </div>
        <button
          className="secondary"
          onClick={() => {
            setDate(localDate())
            all(false)
          }}
        >
          {tr('今天')}{' '}
        </button>
      </div>
      <div className="calendar">
        {(isEnglish()
          ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
          : Array.from('一二三四五六日')
        ).map((x) => (
          <strong key={x}>{x}</strong>
        ))}
        {Array.from({ length: first }, (_, i) => (
          <span key={'empty' + i} />
        ))}
        {Array.from({ length: new Date(y, m + 1, 0).getDate() }, (_, i) => {
          const value = localDate(new Date(y, m, i + 1)),
            events = month.filter((r) => r.date === value)
          return (
            <button
              key={value}
              onClick={() => {
                setDate(value)
                all(false)
              }}
              className={date === value ? 'today' : ''}
            >
              {i + 1}
              {events.length > 0 && (
                <small>
                  {events.length} {tr('项')}
                </small>
              )}
            </button>
          )
        })}
      </div>
      <div className="row between section-title">
        <h2>{whole ? tr('本月日程') : date}</h2>
        <div className="row">
          {!whole && (
            <button className="link" onClick={() => all(true)}>
              {tr('查看全月')}{' '}
            </button>
          )}
          <button className="link" onClick={() => setCreate(true)}>
            {tr('＋ 新建待办')}{' '}
          </button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {!month.some((e) => whole || e.date === date) && <p>{tr('暂无日程')}</p>}
      {month
        .filter((e) => whole || e.date === date)
        .map((e) =>
          e.needs_review ? (
            <div key={e.kind + e.id}>
              <small className="warning">{tr('原日期来源待复核')}</small>
              <EventRow ctx={ctx} event={e} />
            </div>
          ) : (
            <EventRow ctx={ctx} key={e.kind + e.id} event={e} />
          ),
        )}
      {create && <TaskDialog ctx={ctx} date={date} close={() => setCreate(false)} />}
    </section>
  )
}
export function Applications(ctx: Shared) {
  const { data, notify, selected, pick, refresh } = ctx
  const [filter, set] = useState(''),
    [show, open] = useState(!!selected),
    [closed, hide] = useState(false)
  const [manual, showManual] = useState(false)
  const [programName, setProgram] = useState('')
  const [schoolName, setSchool] = useState('')
  const list = data.applications.filter((a) => !filter || a.status === filter)
  const app = list.find((a) => a.slug === selected) || list[0]
  const program = (a: Application) => data.programs.find((p) => p.slug === a.slug)!
  return (
    <>
      <section className="center">
        <Banner
          title={tr('我的申请')}
          sub={tr('共 {count} 份申请 · 进度由你维护', { count: data.applications.length })}
        />
        <div className="row between">
          <select aria-label={tr('筛选进度')} value={filter} onChange={(e) => set(e.target.value)}>
            <option value="">{tr('全部进度')}</option>
            {Object.entries(stages).map(([k, s]) => (
              <option key={k} value={k}>
                {tr(s)}
              </option>
            ))}
          </select>
          <button className="link" onClick={() => showManual(true)}>
            {tr('补录项目')}{' '}
          </button>
          <button className="primary" onClick={() => ctx.go('explore')}>
            <Plus />
            {tr('添加项目')}{' '}
          </button>
        </div>
        {manual && (
          <Dialog title={tr('补录项目')} onClose={() => showManual(false)}>
            <p>{tr('记录选校库暂未收录的项目。仅本人可见，不参与选校匹配。')}</p>
            <label>
              {tr('院校名称')}{' '}
              <input value={schoolName} maxLength={160} onChange={(e) => setSchool(e.target.value)} />
            </label>
            <label>
              {tr('项目名称')}{' '}
              <input value={programName} maxLength={240} onChange={(e) => setProgram(e.target.value)} />
            </label>
            <Action
              className="primary wide"
              disabled={!programName.trim() || !schoolName.trim()}
              notify={notify}
              run={async () => {
                const row = await api<Application>('/applications/personal', 'POST', {
                  school_name: schoolName,
                  program_name: programName,
                })
                await refresh()
                set('')
                pick(row.slug)
                open(true)
                hide(false)
                showManual(false)
                setProgram('')
                setSchool('')
              }}
            >
              {tr('添加个人项目')}{' '}
            </Action>
          </Dialog>
        )}
        {!list.length && (
          <Empty title={tr('这里还没有申请')}>
            <button className="link" onClick={() => ctx.go('explore')}>
              {tr('去选校中心添加项目')}{' '}
            </button>
          </Empty>
        )}
        {list.map((a) => (
          <button
            key={a.id}
            onClick={() => {
              pick(a.slug)
              open(true)
              hide(false)
            }}
            className={'app-entry row ' + (app === a && !closed ? 'selected' : '')}
          >
            <Mark p={program(a)} />
            <span className="grow">
              <strong>{school(program(a))}</strong>
              <small>{program(a).name}</small>
              <small>
                {a.needs_review
                  ? tr('日期待复核 · 原定') + ' ' + a.original_deadline
                  : a.deadline
                    ? tr('截止') + ' ' + a.deadline
                    : tr('截止日期待定')}{' '}
                {tr('· 已关联')} {a.documents.length} {tr('份材料')}{' '}
              </small>
            </span>
            <span className="badge">{tr(stages[a.status])}</span>
            <ChevronRight />
          </button>
        ))}
      </section>
      {app && !closed && (
        <Pane
          title={tr('申请详情')}
          open={show}
          onClose={() => {
            hide(true)
            open(false)
          }}
        >
          <h3>{applicationLabel(ctx, app.id)}</h3>
          <p>{program(app).name}</p>
          {app.program_name ? (
            <small>{tr('个人补录 · 未纳入官网核验库')}</small>
          ) : program(app).qs_rank ? (
            <div className="row wrap">
              <small>
                QS #{program(app).qs_rank} ·{' '}
                {isEnglish() ? 'Requirements pending review' : '招生要求待核实'}
              </small>
              <LinkOut href={program(app).url}>{isEnglish() ? 'Official page' : '查看官网'}</LinkOut>
            </div>
          ) : (
            <button className="link" onClick={() => ctx.go('explore', app.slug)}>
              {tr('查看项目要求')} <ChevronRight />
            </button>
          )}
          <ApplicationPanel key={app.id} ctx={ctx} app={app} />
          <Tracker app={app} refresh={refresh} notify={notify} />
        </Pane>
      )}
    </>
  )
}
function ApplicationPanel({ app, ctx }: { app: Application; ctx: Shared }) {
  const [task, set] = useState(false),
    [doc, select] = useState('')
  const { refresh, notify } = ctx
  const [confirmed, confirmDate] = useState(false)
  const [state, update] = useState({
    status: app.status,
    notes: app.notes,
    deadline: app.deadline || app.original_deadline || '',
  })
  const bind = async (id: number, method: string) => {
    await api('/applications/' + app.id + '/documents/' + id, method)
    select('')
    await refresh()
    notify(tr('材料关联已更新，仅保存在 Shortlist'))
  }
  return (
    <>
      {app.needs_review && (
        <DateReview
          original={app.original_deadline}
          reason={app.review_reason}
          href={ctx.data.programs.find((p) => p.slug === app.slug)?.url}
          checked={confirmed}
          onChange={(value) => {
            confirmDate(value)
            if (!value) update({ ...state, deadline: app.deadline || app.original_deadline || '' })
          }}
        />
      )}
      <div className="pair">
        <label>
          {tr('跟踪阶段')}{' '}
          <select value={state.status} onChange={(e) => update({ ...state, status: e.target.value })}>
            {Object.entries(stages).map(([v, s]) => (
              <option value={v} key={v}>
                {tr(s)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr('跟进日期')}{' '}
          <input
            type="date"
            disabled={app.needs_review && !confirmed}
            required={!!app.needs_review && confirmed}
            value={app.needs_review && !confirmed ? app.deadline || '' : state.deadline}
            onChange={(e) => update({ ...state, deadline: e.target.value })}
          />
        </label>
      </div>
      <label className="block-label">
        {tr('申请备注')}{' '}
        <textarea
          placeholder={tr('写下下一步安排')}
          value={state.notes}
          onChange={(e) => update({ ...state, notes: e.target.value })}
        />
      </label>
      <Action
        notify={notify}
        className="primary wide"
        run={async () => {
          if (app.needs_review && confirmed && !state.deadline)
            throw new Error(tr('请填写核对后的跟进日期。'))
          const changes = !app.needs_review
            ? state
            : confirmed
              ? { ...state, confirm_deadline: true }
              : { status: state.status, notes: state.notes }
          await api('/applications/' + app.id, 'PATCH', changes)
          await refresh()
          confirmDate(false)
          notify(tr('申请记录已更新'))
        }}
      >
        {tr('保存申请记录')}{' '}
      </Action>
      <hr />
      <div className="row between">
        <h3>{tr('申请待办')}</h3>
        <button className="link" onClick={() => set(true)}>
          <Plus />
          {tr('新建待办')}{' '}
        </button>
      </div>
      <TaskList ctx={ctx} tasks={app.tasks} />
      {task && <TaskDialog ctx={ctx} app={app} close={() => set(false)} />}
      <hr />
      <div className="row between">
        <h3>{tr('关联材料')}</h3>
        <button className="link" onClick={() => ctx.go('docs')}>
          {tr('材料库')} <ChevronRight />
        </button>
      </div>
      {app.documents.map((d) => (
        <div className="row between" key={d.id}>
          <span className="ellipsis">
            {d.filename} · v{d.version}
          </span>
          <Action notify={notify} className="link" run={() => bind(d.id, 'DELETE')}>
            {tr('移除')}{' '}
          </Action>
        </div>
      ))}
      <p className="hint">{tr('同份材料只关联一个版本。更换版本不会修改其他申请。')}</p>
      <div className="row">
        <select
          className="grow"
          aria-label={tr('选择材料版本')}
          value={doc}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">{tr('选择材料版本')}</option>
          {ctx.data.files.map((d) => (
            <option key={d.id} value={d.id}>
              {d.filename} · v{d.version}
            </option>
          ))}
        </select>
        <Action
          run={() => bind(Number(doc), 'PUT')}
          disabled={!doc}
          notify={notify}
          className="secondary"
        >
          {tr('关联')}{' '}
        </Action>
      </div>
      <hr />
    </>
  )
}
export function Documents(ctx: Shared) {
  const { data, notify, refresh } = ctx
  const [selected, select] = useState(''),
    [query, search] = useState(''),
    [status, report] = useState(''),
    [show, open] = useState(false)
  const [closed, hide] = useState(false)
  const [filter, setFilter] = useState('')
  const latest = data.files.filter((d, i, a) => a.findIndex((x) => x.group_id === d.group_id) === i)
  const categories = Array.from(new Set(latest.map((d) => d.type)))
  const list = latest.filter(
    (d) =>
      (!filter || d.type === filter) &&
      [d.filename, d.name, d.type, typeLabel(d.type)]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  )
  const updated = (group: string) => {
    if (group) select(group)
    hide(false)
    setFilter('')
    search('')
  }
  const doc = list.find((d) => d.group_id === selected) || list[0]
  async function add(files: File[], prev?: Material) {
    if (!files.length) return
    try {
      const docs = [...data.files]
      let count = 0,
        skipped = 0
      for (const f of files) {
        if (!current(data.user)) return
        report(tr('正在本机保存') + ' ' + f.name)
        try {
          await inspectFile(f)
          const row = await saveFile(data.user, f, docs, prev)
          if (row) {
            count++
            docs.push(row)
            updated(row.group_id)
          }
        } catch (e) {
          if (e instanceof IgnoredMaterial) skipped++
          else throw e
        }
      }
      if (!current(data.user)) return
      await refresh()
      notify(
        (count
          ? tr('已保存') + ' ' + count + ' ' + tr('份材料。')
          : skipped === files.length
            ? ''
            : tr('内容已存在，已恢复本机副本。')) +
          (skipped ? tr('已跳过') + ' ' + skipped + ' ' + tr('份隐藏、脚本、凭据或备份文件。') : ''),
      )
    } catch (e) {
      if (!current(data.user)) return
      notify(message(e))
      await refresh()
    } finally {
      report('')
    }
  }
  return (
    <>
      <section className="center">
        <Banner
          title={tr('个人材料库')}
          sub={tr('文件原件保存在本设备，账号同步名称、版本及摘要指纹。')}
        />
        <div className="row wrap filing-bar">
          <label className="search">
            <Search />
            <input
              aria-label={tr('搜索材料')}
              placeholder={tr('搜索文件名称或分类')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <label className="primary">
            <Plus />
            {tr('导入材料')}{' '}
            <input
              className="sr"
              disabled={!!status}
              type="file"
              multiple
              onChange={(e) => {
                void add(Array.from(e.target.files || []))
                e.target.value = ''
              }}
            />
          </label>
        </div>
        <div className="row wrap filing-controls">
          <select
            aria-label={tr('按材料分类筛选')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">
              {tr('全部分类（')}
              {latest.length}）
            </option>
            {categories.map((type) => (
              <option key={type} value={type}>
                {typeLabel(type)}（{latest.filter((d) => d.type === type).length}）
              </option>
            ))}
          </select>
          <FilingActions ctx={ctx} disabled={!!status} updated={updated} />
        </div>
        <Backup {...ctx} />
        <div className="section-title row between">
          <h2>
            {filter ? typeLabel(filter) : tr('全部材料')} <small>{list.length}</small>
          </h2>
          <span className="hint">{status || tr('本机存储')}</span>
        </div>
        {list.map((d) => (
          <button
            key={d.id}
            className={'app-entry row ' + (d === doc && !closed ? 'selected' : '')}
            onClick={() => {
              select(d.group_id)
              open(true)
              hide(false)
            }}
          >
            <FileText className="doc-icon" />
            <span className="grow">
              <strong>{d.filename}</strong>
              <small>
                {typeLabel(d.type)} · v{d.version} · {d.created_at.slice(0, 10)}
              </small>
            </span>
            <ChevronRight />
          </button>
        ))}
        {!list.length && (
          <Empty title={latest.length ? tr('没有匹配的材料') : tr('暂无材料')}>
            {latest.length ? (
              <button className="link" onClick={() => updated('')}>
                {tr('清空筛选')}{' '}
              </button>
            ) : (
              <p>{tr('可选择文件或文件夹，导入后在本机核对正文。')}</p>
            )}
          </Empty>
        )}
      </section>
      {doc && !closed && (
        <Pane
          title={tr('文件详情')}
          open={show}
          onClose={() => {
            hide(true)
            open(false)
          }}
        >
          <div className="doc-preview">
            <FileText />
            {doc.filename}
          </div>
          <DocumentOptions key={doc.id} doc={doc} ctx={ctx} updated={updated} />
          <p>{tr('原件只在导入时的浏览器或客户端中可用，清除站点数据前请另存备份。')}</p>
          <label className="secondary">
            <Upload />
            {tr('保存新版本')}{' '}
            <input
              type="file"
              className="sr"
              disabled={!!status}
              onChange={(e) => {
                void add(Array.from(e.target.files || []), doc)
                e.target.value = ''
              }}
            />
          </label>
          <hr />
          <h3>{tr('版本记录')}</h3>
          {data.files
            .filter((d) => d.group_id === doc.group_id)
            .map((d) => (
              <div className="row list-entry" key={d.id}>
                <span className="grow">
                  <strong>
                    v{d.version} · {d.filename}
                  </strong>
                  <small>
                    {d.created_at.slice(0, 10)} · {Math.ceil(d.size / 1024)} KB
                  </small>
                  {data.applications
                    .filter((a) => a.documents.some((f) => f.id === d.id))
                    .map((a) => (
                      <small key={a.id}>
                        {applicationLabel(ctx, a.id)} {tr('使用中')}
                      </small>
                    ))}
                </span>
                <Action className="link" notify={notify} run={() => download(data.user, d)}>
                  <Download />
                  {tr('下载')}{' '}
                </Action>
              </div>
            ))}
          <button className="link" onClick={() => ctx.go('apps')}>
            {tr('前往申请关联版本')} <ChevronRight />
          </button>
        </Pane>
      )}
    </>
  )
}
export function Offers(ctx: Shared) {
  const { rows, error, loading } = useRecords<Offer>('/offers', ctx)
  const letters = ctx.data.files.filter((doc) => doc.type === 'Offer')
  const kinds: Record<string, string> = {
    conditional: tr('有条件录取'),
    unconditional: tr('无条件录取'),
    formal: tr('正式录取，未标条件'),
    verbal: tr('口头录取 · 待正式信'),
  }
  return (
    <section className="center">
      <Banner title={tr('Offer 中心')} sub={tr('核对录取条件、留位费和最晚回复日期')} />
      {error && <p role="alert">{error}</p>}
      {letters.length > 0 && <OfferLetters ctx={ctx} letters={letters} />}
      {!!letters.length && !!rows.length && (
        <h2>
          {tr('录取记录')} <small>{rows.length}</small>
        </h2>
      )}
      {!loading && !rows.length && !letters.length && (
        <Empty title={tr('尚未记录录取通知')}>
          <p>{tr('在「我的申请」中选择项目，展开录取记录即可添加。')}</p>
          <button className="primary" onClick={() => ctx.go('apps')}>
            {tr('管理申请')}{' '}
          </button>
        </Empty>
      )}
      <div className="cards">
        {rows
          .sort(
            (a, b) =>
              Number(b.status === 'pending') - Number(a.status === 'pending') ||
              (a.deadline || 'z').localeCompare(b.deadline || 'z'),
          )
          .map((o) => (
            <article className="card" key={o.id}>
              <h3>{applicationLabel(ctx, o.application_id)}</h3>
              <p>
                {kinds[o.kind] || tr('录取类型待核实')} ·{' '}
                {(
                  {
                    review: tr('接受情况待核实'),
                    pending: tr('待决定'),
                    accepted: tr('已接受'),
                    declined: tr('已放弃'),
                    expired: tr('已过期'),
                  } as Record<string, string>
                )[o.status] || tr('接受情况待核实')}
              </p>
              <dl>
                <div>
                  <dt>{tr('回复期限')}</dt>
                  <dd>{o.kind === 'verbal' ? tr('等待正式信') : o.deadline || tr('待核实')}</dd>
                </div>
                <div>
                  <dt>{tr('留位费或首期学费')}</dt>
                  <dd>
                    {o.deposit != null
                      ? (o.currency || '') + ' ' + Number(o.deposit).toLocaleString(locale())
                      : tr('待核实')}
                  </dd>
                </div>
              </dl>
              <p>{o.conditions}</p>
              <p>{o.notes}</p>
              <button
                className="link"
                onClick={() =>
                  ctx.go('apps', ctx.data.applications.find((a) => a.id === o.application_id)?.slug)
                }
              >
                {tr('查看申请')} <ChevronRight />
              </button>
            </article>
          ))}
      </div>
    </section>
  )
}
