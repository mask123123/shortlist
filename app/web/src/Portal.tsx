'use client'
import { schoolInfo } from './schools'
import { ReviewForm } from './Preparation'
import { isEnglish, t as tr } from './i18n'
import { useRef, useState } from 'react'
import { ArrowUpRight, Globe, Search, ShieldCheck, TriangleAlert, UserRound } from 'lucide-react'
import {
  api,
  current,
  message,
  programTitle,
  requireCurrent,
  school,
  stages,
  type Application,
  type Profile,
  type Program,
} from './client'
import { Action, Banner, Dialog, Empty, LinkOut, Mark, type Shared } from './ui'
import './portal.css'

type Request = {
  userId: number
  slug: string
  title: string
  officialUrl: string
  url: string
  profile: Record<string, string | number>
}
type Desktop = {
  supportedPrograms?: string[]
  openPortal?: (url: string) => Promise<void>
  startApplication?: (request: Request) => Promise<void>
}

// Never pass the profile object itself, document excerpts, preferences or personal notes to the browser.
const fields = [
  'name',
  'email',
  'university',
  'major',
  'degree',
  'graduation_year',
  'graduation_month',
  'gpa',
  'gpa_scale',
  'rank',
  'ielts',
  'ielts_min',
  'ielts_listening',
  'ielts_reading',
  'ielts_writing',
  'ielts_speaking',
  'ielts_date',
  'toefl',
  'gre',
  'gre_writing',
  'gmat',
  'work_months',
]
function basicFields(profile: Profile) {
  const result: Request['profile'] = {}
  for (const key of fields) {
    const v = profile[key]
    if (typeof v === 'number' && Number.isFinite(v)) result[key] = v
    if (typeof v === 'string' && v.trim() && v.length <= 256) result[key] = v.trim()
  }
  return result
}

function schoolRoot(url: string) {
  try {
    const host = new URL(url).hostname
    return host.match(/(?:^|\.)(hku\.hk|[a-z0-9-]+\.edu\.(?:hk|sg))$/)?.[1]
  } catch {
    return undefined
  }
}

// Give immediate feedback. The native process separately checks the catalog and every request.
function checkEntry(raw: string, root: string | undefined) {
  try {
    const u = new URL(raw)
    if (
      !/^https:\/\/[^/]/i.test(raw) ||
      !root ||
      schoolRoot(raw) !== root ||
      u.protocol !== 'https:' ||
      u.port ||
      u.username ||
      u.password ||
      /[\s\\\u0000-\u001f]/.test(raw)
    )
      throw Error()
    let text = u.href
    for (let i = 0; i < 3 && /%[a-f\d]{2}/i.test(text); i++) text = decodeURIComponent(text)
    if (/%[a-f\d]{2}|\/\/|[\\\u0000-\u001f]|(?:javascript|data|file|https?):/i.test(text.slice(8)))
      throw Error()
    if (/[?&#](?:access_token|id_token|password|passwd|token|sessionid|api_key|otp|ticket)=/i.test(text))
      throw Error()
    if (
      /payment|checkout|cashier|deposit|billing|(?:credit|debit)[-_]?card|epay|paypal|alipay|wechatpay|applepay|stripe|settlefee|pay(?:fee|now|online|gateway|order|bill|amount|tuition|application)|(?:^|[^a-z])pay(?:[^a-z]|$)|支付|付款|[交缴繳][费費款]|信用卡|留位[费費]/i.test(
        text,
      )
    )
      return tr('付款入口已停用，请使用学校的网申入口。')
    return ''
  } catch {
    return tr('请使用同一学校的 HTTPS 网址，移除外站跳转或登录凭据。')
  }
}

function progress(a?: Application) {
  if (!a) return ''
  if (!['draft', 'preparing'].includes(a.status)) return tr(stages[a.status]) || tr('已有申请记录')
  if (a.submission_status === 'confirmed') return tr('学校已确认')
  if (a.submission_status === 'submitted') return tr('已提交')
  if (a.decision_status && a.decision_status !== 'pending') return tr('已有申请结果')
  return ''
}

function Start({
  ctx,
  p,
  start,
  close,
}: {
  ctx: Shared
  p: Program
  start: NonNullable<Desktop['startApplication']>
  close: () => void
}) {
  const [entry, setEntry] = useState('')
  const [checked, confirm] = useState(false)
  const [error, fail] = useState('')
  const [busy, launch] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const record = ctx.data.applications.find((a) => a.slug === p.slug)
  const status = progress(record)
  const root = schoolRoot(p.url)
  const url = entry.trim() || p.url
  const problem = checkEntry(url, root)
  const user = ctx.data.user
  async function open() {
    if (busy || problem || (status && !checked)) return
    launch(true)
    fail('')
    try {
      requireCurrent(user)
      const [profile, records] = await Promise.all([
        api<Profile>('/profile'),
        api<Application[]>('/applications'),
      ])
      requireCurrent(user)
      if (!panel.current) return
      if (progress(records.find((a) => a.slug === p.slug)) !== status) {
        await ctx.refresh()
        confirm(false)
        fail(tr('申请进度刚刚变化，请重新核对。'))
        return
      }
      await start({
        url,
        officialUrl: p.url,
        title: p.name.slice(0, 300),
        slug: p.slug,
        userId: user.id,
        profile: basicFields(profile),
      })
      if (panel.current && current(user)) close()
    } catch (e) {
      if (current(user)) fail(message(e))
    } finally {
      launch(false)
    }
  }
  return (
    <Dialog title={tr('辅助网申')} onClose={close}>
      <div className="portal-start" ref={panel}>
        <div className="row">
          <Mark p={p} />
          <div className="grow">
            <strong>{school(p)}</strong>
            <small>{p.name}</small>
          </div>
        </div>
        <label>
          {tr('网申入口')}{' '}
          <input
            aria-label={tr('网申入口')}
            autoComplete="off"
            spellCheck={false}
            maxLength={4096}
            type="url"
            value={entry}
            placeholder={tr('留空从项目官网进入')}
            disabled={busy}
            onChange={(e) => {
              setEntry(e.target.value)
              fail('')
              confirm(false)
            }}
            aria-invalid={!!problem}
            aria-describedby="portal-hint"
          />
        </label>
        <p id="portal-hint" className="hint">
          {tr('可粘贴')} {root} {tr('或其子域名的网申网址。请勿粘贴含登录凭据的链接。')}{' '}
        </p>
        <ol>
          <li>{tr('进入学校系统后自行登录。点击「识别与填写」，勾选要填入当前页面的档案信息。')}</li>
          <li>{tr('自行上传附件、切换步骤并确认声明。最后点击「核对递交」，确认后才会执行递交。')}</li>
          <li>{tr('付款已停用。请根据学校回执在「我的申请」更新进度。')}</li>
        </ol>
        {status && (
          <label className="portal-repeat">
            <input
              type="checkbox"
              disabled={busy}
              checked={checked}
              onChange={(e) => confirm(e.target.checked)}
            />
            <span>
              <TriangleAlert size={15} /> {tr('该项目')}
              {status}
              {tr('。我已核对现有申请，会避免重复递交。')}{' '}
            </span>
          </label>
        )}
        {(problem || error) && (
          <p role="alert" className="error">
            {problem || error}
          </p>
        )}
        <div className="row between wrap">
          <button className="link" onClick={close}>
            {tr('取消')}{' '}
          </button>
          <button
            className="primary"
            disabled={busy || !!problem || (!!status && !checked)}
            onClick={open}
          >
            {busy ? tr('正在打开…') : tr('打开网申浏览器')} <ArrowUpRight />
          </button>
        </div>
      </div>
    </Dialog>
  )
}

export function Portal(ctx: Shared) {
  const [query, change] = useState('')
  const [selected, select] = useState<Program>()
  const [demo, preview] = useState<Program>()
  const app =
    typeof window === 'undefined' ? undefined : (window as Window & { shortlist?: Desktop }).shortlist
  const start = app?.startApplication
  const catalog = ctx.data.programs.filter((p) => !p.personal && !p.qs_rank && p.url)
  const mine = catalog.filter((p) => p.application_id || p.favorite)
  const [limit, setLimit] = useState(120)
  const [all, showAll] = useState(mine.length === 0)
  const visible = (all ? catalog : mine).filter((p) =>
    [p.school, programTitle(p), p.name, p.slug, schoolInfo(p.school)?.short]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  return (
    <section className="center portal">
      <Banner
        title={tr('网申浏览器')}
        sub={
          start
            ? tr('选择项目，使用个人档案辅助填写，核对后递交。')
            : tr('从项目官网进入学校的申请系统。')
        }
      />
      <div className="portal-note row">
        <ShieldCheck size={20} />
        <span className="grow">
          {start
            ? tr('填入网页前可逐项核对。递交需单独确认，付款已停用。')
            : app?.openPortal
              ? tr('当前版本仅支持只读浏览，请更新 Mac 版使用辅助网申。')
              : isEnglish()
                ? 'Add a program to Applications to prefill a practice form. Only you can submit on the university website.'
                : '加入申请清单后，可使用档案与已保存的文书预填演示表单。正式递交需本人前往院校官网。'}
        </span>
        {start && (
          <button className="link" onClick={ctx.edit}>
            <UserRound />
            {tr('核对档案')}{' '}
          </button>
        )}
      </div>
      <div className="portal-controls row">
        <div className="seg" role="group" aria-label={tr('项目范围')}>
          <button aria-pressed={!all} onClick={() => showAll(false)}>
            {tr('我的项目')} {mine.length}
          </button>
          <button aria-pressed={all} onClick={() => showAll(true)}>
            {tr('全部项目')} {catalog.length}
          </button>
        </div>
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label={tr('查找入口')}
            placeholder={tr('搜索学校、简称或项目')}
            value={query}
            onChange={(e) => change(e.target.value)}
          />
        </label>
      </div>
      {ctx.data.programs.some((p) => p.personal) && (
        <p className="hint">
          {tr('这里只列出有官网入口的目录项目。手动补录的项目可在「我的申请」查看。')}
        </p>
      )}
      {!visible.length && (
        <Empty title={query.trim() ? tr('未找到匹配项目') : tr('收藏或加入申请后，项目会出现在这里')}>
          <button
            className="link"
            onClick={() => {
              showAll(true)
              change('')
            }}
          >
            {tr('查看全部项目')}{' '}
          </button>
        </Empty>
      )}
      {visible.slice(0, limit).map((p) => {
        const a = ctx.data.applications.find((item) => item.slug === p.slug)
        const status = progress(a)
        const supported = !app?.supportedPrograms || app.supportedPrograms.includes(p.slug)
        return (
          <article key={p.slug} className="portal-program">
            <Mark p={p} />
            <div className="grow">
              <div className="row wrap">
                <strong>{school(p)}</strong>
                {(a || p.favorite) && (
                  <small
                    className={
                      a && (a.status === 'offer' || a.decision_status === 'offer') ? 'pass' : ''
                    }
                  >
                    {status || (a ? tr(stages[a.status]) : tr('已收藏'))}
                  </small>
                )}
              </div>
              <div>{p.name}</div>
              <small>{p.url.split('/')[2]}</small>
            </div>
            <div className="portal-actions row">
              {app?.openPortal && supported ? (
                <Action notify={ctx.notify} className="link" run={() => app.openPortal!(p.url)}>
                  <Globe />
                  {tr('只读官网')}{' '}
                </Action>
              ) : (
                <LinkOut href={p.url}>{tr('打开官网')}</LinkOut>
              )}
              {a && (
                <button className="secondary" onClick={() => preview(p)}>
                  {isEnglish() ? 'Demo prefill' : '演示预填'}
                </button>
              )}
              {start && supported && (
                <button className="secondary" onClick={() => select(p)}>
                  {tr('辅助网申')} <ArrowUpRight />
                </button>
              )}
            </div>
          </article>
        )
      })}
      {visible.length > limit && (
        <button className="secondary wide" onClick={() => setLimit(limit + 120)}>
          {isEnglish() ? 'Show more' : '加载更多'} · {limit} / {visible.length}
        </button>
      )}
      {demo && (
        <ReviewForm
          key={demo.slug}
          program={demo}
          profile={ctx.data.profile}
          application={ctx.data.applications.find((a) => a.slug === demo.slug)!}
          close={() => preview(undefined)}
        />
      )}
      {start && selected && (
        <Start
          key={selected.slug}
          p={selected}
          start={start}
          ctx={ctx}
          close={() => select(undefined)}
        />
      )}
    </section>
  )
}
