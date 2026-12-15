'use client'
import { regions } from './onboarding/Goals'
import { World, WorldButton } from './World'
import { schoolInfo } from './schools'
import { t, isEnglish } from './i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { catalog as catalogText } from './locales/catalog'
import { AskButton } from './PersonalModel'
import { classification, classifications } from './academics'
import { fieldTitles } from './onboarding/extraction'
import {
  ArrowUp,
  Bookmark,
  Check,
  CircleHelp,
  CircleCheck,
  CircleAlert,
  ChevronRight,
  Plus,
  Search,
  FlaskConical,
  ArrowLeftRight,
  Undo2,
  Sparkles,
  LibraryBig,
  CalendarClock,
  Globe,
  X,
} from 'lucide-react'
import { api, fields, school, statusMap, tuition, type Profile, type Program, message } from './client'
import { Action, Banner, Dialog, Empty, LinkOut, Mark, Pane, ProgramName, type Shared } from './ui'
const names: Record<string, string> = {
  reference_count: '推荐信数量',
  tuition_currency: '学费币种',
  tuition_basis: '学费口径',
  start_month: '入学月份',
  application_fee_currency: '申请费币种',
  degree: '学历与先修课',
  moi: '语言豁免',
  test_required: '考试要求',
  work_policy: '工作经验',
  gre_min: 'GRE 最低分',
  gre_writing_min: 'GRE 写作最低分',
  academic_grade_min: '平均等级要求',
  honours_min: '学位荣誉要求',
  work_months_preferred: '工作经验偏好',
  gmat_min: 'GMAT 最低分',
  toefl_legacy: '旧制托福',
  requirements: '学术与经历要求',
  english_policy: '英语要求',
  test_policy: 'GRE / GMAT',
  english: '语言',
  tests: '标化',
  work: '工作经验',
  academic: '学术',
  budget: '预算',
  country: '地区',
  field: '方向',
  tuition: '学费',
  tuition_text: '收费方式',
  cycle: '入学季',
  deadline: '申请轮次',
  deadlines: '申请轮次',
  ielts: '雅思总分',
  ielts_min: '雅思单项',
  toefl: '托福',
  moi_allowed: '授课语言豁免',
  duration_months: '学制',
  courses: '课程',
  credits: '学分',
  structure: '课程结构',
  application_fee: '申请费',
}
const english = (p: Program, profile: Profile) =>
  ['ielts', 'ielts_min'].map((key) => {
    const min = key === 'ielts' ? p.ielts : p.ielts_min,
      num = profile[key]
    const status = !min || num == null ? 'unknown' : num >= min ? 'pass' : 'warning'
    return {
      name: t(names[key]),
      min: min ?? t('待核实'),
      num: num ?? t('未填写'),
      status,
      label:
        status === 'unknown'
          ? t('待核对')
          : status === 'pass'
            ? t('达标')
            : t('差 {points}', { points: (min! - num).toFixed(1) }),
    }
  })
const probeLabel: Record<string, string> = {
  matched: '引用原文一致',
  failed: '未能完整检查',
  changed: '引用原文变化',
  needs_review: '待补充依据',
}
type Probe = (
  slug: string,
) => Promise<
  | { ok: false; reason: 'busy' | 'invalid' | 'unavailable' | 'cancelled' }
  | ({ ok: true; slug: string; cached: boolean } & NonNullable<Program['monitor']>)
>
type ProofProps = { p: Program; reload: () => Promise<void> }
function CheckSummary({ p, reload }: ProofProps) {
  const m = p.monitor
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [refreshOnly, retry] = useState(false)
  const inspect = (window as Window & { shortlist?: { checkProgram?: Probe } }).shortlist?.checkProgram
  async function check() {
    if (busy || !inspect) return
    setBusy(true)
    setFeedback('')
    let checked = refreshOnly
    try {
      let summary = t('目录已刷新')
      if (!refreshOnly) {
        const result = await inspect(p.slug)
        if (!result.ok) {
          setFeedback(
            {
              cancelled: t('已取消检查'),
              invalid: t('项目不在本机核验目录中。'),
              unavailable: t('检查服务暂时不可用，请稍后重试。'),
              busy: t('正在检查其他项目，请稍后重试。'),
            }[result.reason],
          )
          return
        }
        if (result.slug !== p.slug) throw new Error()
        checked = true
        summary =
          (result.cached ? t('已复用近期检查') : t('检查完成')) + ' · ' + t(probeLabel[result.status])
      }
      await reload()
      retry(false)
      setFeedback(summary)
    } catch {
      retry(checked)
      setFeedback(
        checked
          ? t('已完成检查，但目录刷新失败。请刷新后再参考当前信息。')
          : t('未能完成检查，请稍后重试。'),
      )
    } finally {
      setBusy(false)
    }
  }
  if (!m) return null
  return (
    <div className="notice snapshot">
      <div className="row between">
        <strong className={m.status === 'matched' ? 'pass' : 'warning'}>
          {t(probeLabel[m.status])}
        </strong>
        <small>{t('已读取 {read}/{total} 页', { read: m.total - m.failed, total: m.total })}</small>
      </div>
      <small>
        {t('检查时间')}{' '}
        {m.checked_at
          ? new Date(m.checked_at).toLocaleString(isEnglish() ? 'en-GB' : 'zh-CN', {
              timeZone: 'Asia/Shanghai',
              hour12: false,
            })
          : t('未知')}{' '}
        {t('· 北京时间')}
      </small>
      {m.changed.length > 0 && (
        <p className="warning">
          {t('待复核 ·')} {m.changed.map((v) => t(names[v] || v)).join(isEnglish() ? ', ' : '、')}
        </p>
      )}
      {inspect && !p.personal && (
        <>
          <button className="secondary wide" disabled={busy} onClick={check}>
            <Globe />
            {busy ? t('正在检查…') : refreshOnly ? t('重新刷新目录') : t('检查本项目官网')}
          </button>
          <small className="probe-help">
            {t('仅访问公开页面。成功后 24 小时内复用结果，失败后 30 分钟可重试。')}
          </small>
          {feedback && (
            <p className="probe-feedback" role="status">
              {feedback}
            </p>
          )}
        </>
      )}
    </div>
  )
}
function Proof({ p, reload }: ProofProps) {
  const unique = p.evidence.filter(
    (e, i, a) => e.quote && a.findIndex((v) => v.url === e.url && v.quote === e.quote) === i,
  )
  return (
    <div className="sources">
      <CheckSummary key={p.slug} p={p} reload={reload} />
      <h3>
        {t('人工核验')} <small>{p.verified_at || t('待更新')}</small>
      </h3>
      {p.warnings.map((w) => (
        <p key={w} className="hint">
          {catalogText(w)}
        </p>
      ))}
      {unique.map((e) => (
        <article className="source" key={e.field + e.quote}>
          <div className="row between">
            <strong>{t(names[e.field] || e.field)}</strong>
            <small>{t(statusMap[e.status] || '待核实')}</small>
          </div>
          <blockquote>{e.quote}</blockquote>
          <LinkOut href={e.url}>{e.url.split('/')[2]}</LinkOut>
        </article>
      ))}
      {!unique.length && <p>{t('尚未取得该申请季的可核实原文。')}</p>}
      <LinkOut href={p.url}>{t('访问项目官网')}</LinkOut>
    </div>
  )
}
function Compare({ programs, close }: { programs: Program[]; close: () => void }) {
  const lines: [string, (p: Program) => ReactNode][] = [
    [t('项目'), (p) => <ProgramName p={p} />],
    [t('入学季'), (p) => p.cycle || t('待核实')],
    [t('学费'), tuition],
    [t('下一轮'), (p) => p.next_deadline || t('待核实')],
    [t('语言要求'), (p) => catalogText(p.english_policy) || t('待核实')],
    ['GRE / GMAT', (p) => catalogText(p.test_policy) || t('待核实')],
    [t('学历与经历'), (p) => catalogText(p.requirements) || t('待核实')],
    [t('核验情况'), (p) => t(statusMap[p.status])],
  ]
  return (
    <Dialog title={t('项目对比')} onClose={close}>
      <div className="compare">
        <table>
          <thead>
            <tr>
              <th>{t('对比项')}</th>
              {programs.map((p) => (
                <th key={p.slug}>
                  <Mark p={p} />
                  {school(p)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map(([label, get]) => (
              <tr key={label}>
                <th>{label}</th>
                {programs.map((p) => (
                  <td key={p.slug}>{get(p)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  )
}
function simulationChanges(real: Profile, hypothetical: Profile) {
  return (
    Object.entries(hypothetical)
      .flatMap(([key, value]) => {
        if ((real[key] ?? null) === value) return []
        const label = fieldTitles[key as keyof typeof fieldTitles]
        const classified = classification(key)?.[value]
        return [t(label) + ' ' + (classified ? t(classified) : (value ?? t('未填写')))]
      })
      .join(' · ') || t('当前条件与档案相同')
  )
}
function Simulation({
  profile,
  set,
  close,
}: {
  profile: Profile
  set: (v: Profile) => Promise<void>
  close: () => void
}) {
  const [error, err] = useState(''),
    [busy, wait] = useState(false)
  return (
    <Dialog title={t('模拟成绩')} onClose={close}>
      <p>{t('调整后立即重算匹配结果。模拟值仅用于本页，个人档案保持不变。')}</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const inputs = new FormData(e.currentTarget)
          wait(true)
          try {
            await set(
              Object.fromEntries(
                [...inputs.entries()].map(([k, v]) => [
                  k,
                  v === '' ? null : classification(k) ? v : Number(v),
                ]),
              ),
            )
            close()
          } catch (e) {
            err(message(e))
          } finally {
            wait(false)
          }
        }}
      >
        <div className="pair">
          {(
            [
              ['ielts', t('雅思总分'), 9, 0.5],
              ['ielts_min', t('最低单项'), 9, 0.5],
              ['gre', t('GRE 总分'), 340, 1],
              ['gre_writing', t('GRE 写作'), 6, 0.5],
              ['toefl', t('托福'), 120, 0.5],
              ['gmat', 'GMAT', 805, 1],
              ['gpa', t('均分 / GPA'), profile.gpa_scale || 100, 0.001],
              ['work_months', t('工作月数'), 1200, 1],
            ] as const
          ).map(([key, title, max, step]) => (
            <label key={key}>
              {title}
              <input
                type="number"
                name={key}
                step={step}
                min={0}
                max={max}
                defaultValue={profile[key] ?? ''}
                placeholder={t('未填写')}
              />
            </label>
          ))}
          {Object.entries(classifications).map(([key, options]) => (
            <label key={key}>
              {t(fieldTitles[key as keyof typeof classifications])}
              <select name={key} defaultValue={profile[key] ?? ''}>
                <option value="">{t('未列明')}</option>
                {Object.entries(options).map(([value, label]) => (
                  <option value={value} key={value}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button className="primary wide" disabled={busy}>
          {t('应用模拟成绩')}
        </button>
      </form>
    </Dialog>
  )
}
export default function Explorer(ctx: Shared) {
  const { data, go, notify, refresh, selected, pick } = ctx
  const [world, showWorld] = useState(selected.startsWith('qs-'))
  const isFav = location.hash === '#favorites',
    monitor = location.hash === '#monitor'
  const catalog = data.programs.filter((p) => !p.personal && (!p.qs_rank || isFav))
  const [limit, setLimit] = useState(120)
  const [query, setQuery] = useState(''),
    [region, setRegion] = useState(''),
    [field, setField] = useState(''),
    [filter, setFilter] = useState(''),
    [order, setOrder] = useState('match')
  const [side, show] = useState(!!selected),
    [closed, hide] = useState(false),
    [tab, setTab] = useState(monitor ? '官网依据' : '条件匹配')
  const [compare, setCompare] = useState<string[]>([]),
    [modal, setModal] = useState(''),
    [hyp, setHyp] = useState<Profile | null>(null),
    [sim, setSim] = useState<Program[] | null>(null)
  const [reply, say] = useState(''),
    [cmd, type] = useState(''),
    [monitorFilter, watch] = useState('')
  const [note, record] = useState<string | null>(null),
    [memory, remember] = useState<{ title: string; content: string }[]>([])
  const [reload, bump] = useState(0)
  useEffect(() => {
    let active = true
    if (!monitor)
      api<{ category: string; application_id: number | null; title: string; content: string }[]>(
        '/memories',
      )
        .then((rows) => {
          if (active) remember(rows.filter((m) => m.category === 'preference' && !m.application_id))
        })
        .catch(() => {})
    return () => {
      active = false
    }
  }, [monitor, reload])
  useEffect(() => {
    say('')
    type('')
    record(null)
  }, [selected, query, filter, monitorFilter, field, region, order])
  const profile = { ...data.profile, ...hyp }
  const merge = (p: Program) => sim?.find((q) => q.slug === p.slug)?.match || p.match
  const list = catalog
    .filter(
      (p) =>
        (!monitorFilter || p.monitor?.status === monitorFilter) &&
        (!isFav || p.favorite) &&
        (!region || p.country === region) &&
        (!field || p.field === field) &&
        (!filter || p.status === filter) &&
        [
          school(p),
          schoolInfo(p.school)?.zh,
          schoolInfo(p.school)?.short,
          p.field,
          fields[p.field],
          t(fields[p.field] || p.field),
          p.name,
          p.name_zh,
          p.school,
          p.slug,
        ]
          .join(' ')
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) =>
      order === 'date'
        ? (a.next_deadline || '9999').localeCompare(b.next_deadline || '9999')
        : merge(b).score - merge(a).score ||
          Number(b.status === 'verified') - Number(a.status === 'verified') ||
          Number(!!b.verified_at) - Number(!!a.verified_at) ||
          Number(b.slug === 'hkust-msba') - Number(a.slug === 'hkust-msba'),
    )
  const current = list.find((p) => p.slug === selected) || list[0]
  const visible = list.slice(0, limit)
  if (current && !visible.includes(current)) visible.unshift(current)
  useEffect(() => {
    if (selected) show(true)
  }, [selected])
  function open(p: Program) {
    pick(p.slug)
    show(true)
    hide(false)
    say('')
  }
  async function favorite(p: Program, desired = !p.favorite) {
    if (p.favorite === desired) return
    await api('/favorites/' + p.slug, desired ? 'PUT' : 'DELETE')
    await refresh()
    notify(desired ? t('已加入我的收藏') : t('已取消收藏'))
  }
  async function apply(p: Program) {
    if (!p.application_id) {
      await api('/applications', 'POST', { slug: p.slug })
      await refresh()
      notify(t('已加入申请清单，未向院校提交'))
    }
    go('apps', p.slug)
  }
  async function command() {
    const text = cmd.trim()
    if (!text || !current) return
    type('')
    try {
      const rememberCommand =
        /^(?:(?:请|帮我)?(?:记住|记一下|记录偏好)|(?:please )?remember(?: that)?\b)[：:，, ]*/i
      // Only explicit affirmative commands change saved programs. Questions and
      // free-form text containing "save" should not change a student's list.
      const favoriteCommand =
        /^(?:please )?(?:(?:save|bookmark|favou?rite)(?: (?:this|it|this program))?|add(?: (?:this|it|this program))? to (?:my )?favou?rites)[.!]?$/i
      const removeCommand =
        /^(?:please )?(?:unsave|unbookmark|unfavou?rite|remove(?: (?:it|this|this program))? from (?:my )?favou?rites)[.!]?$/i
      if (rememberCommand.test(text)) {
        const content = text.replace(rememberCommand, '')
        if (!content) {
          say(t('比如“记住我希望项目有实习课程”。保存前你可以修改内容。'))
          return
        }
        record(content)
      } else if (/记忆|我的偏好|我喜欢什么|\b(?:preferences?|memories)\b/i.test(text))
        say(
          memory.length
            ? t('你已保存的选校偏好 · ') + memory.map((m) => m.content).join(isEnglish() ? ', ' : '、')
            : t('你还没有记录偏好，试试“记住我希望项目有实习课程”。'),
        )
      else if (/收藏/.test(text) || favoriteCommand.test(text) || removeCommand.test(text)) {
        if (
          /不要|不想|别|不需要|是否|吗|[?？]|为什么|怎么|能否|\b(?:no|not|never|don't|don’t)\b/i.test(
            text,
          )
        ) {
          say(t('没有更改收藏。要修改时请直接说“收藏这个项目”或“取消收藏”。'))
          return
        }
        const desired = !removeCommand.test(text) && !/取消|移除|删除/.test(text)
        await favorite(current, desired)
        say(desired ? t('已收藏当前项目，点击书签可撤销。') : t('已取消收藏。'))
      } else if (/\b(?:save|unsave|bookmark|unbookmark|favou?rites?)\b/i.test(text)) {
        say(t('没有更改收藏。要修改时请直接说“收藏这个项目”或“取消收藏”。'))
      } else if (/模拟|假设|simulate|what[- ]if|hypothetical/i.test(text)) {
        setModal('模拟')
      } else if (
        /gre|gmat|工作|均分|绩点|gpa|平均等级|字母等级|荣誉|work|experience|grades?|honou?rs/i.test(text)
      ) {
        const field = /gre|gmat/i.test(text)
          ? 'tests'
          : /工作|work|experience/i.test(text)
            ? 'work'
            : 'academic'
        say(
          catalogText(merge(current).checks.find((c) => c.field === field)?.message) ||
            catalogText(current.requirements) ||
            t('对应要求尚未核实。'),
        )
      } else if (/官网|来源|依据|source|official|website|evidence/i.test(text)) {
        setTab('官网依据')
      } else if (/截止|日期|时间|deadline|date|when/i.test(text))
        say(
          current.next_deadline
            ? t('下一次已核实的截止日期是 {date}，请核对具体轮次与时区。', {
                date: current.next_deadline,
              })
            : t('没有核实过的后续截止日期，请查阅项目官网。'),
        )
      else if (/学费|预算|tuition|budget|cost|fees?/i.test(text)) say(tuition(current))
      else if (/雅思|语言|英语|ielts|toefl|language|english/i.test(text))
        say(
          [
            catalogText(current.english_policy) || t('语言要求有待核实。'),
            ...english(current, profile).map((v) => v.name + ' ' + v.label),
          ].join(' '),
        )
      else if (/条件|匹配|要求|match|fit|eligible|requirements?/i.test(text)) {
        setTab('条件匹配')
        say(merge(current).risks.map(catalogText).join(' ') || t('请逐项核对尚未确定的要求。'))
      } else
        say(
          t(
            '规则助手支持“记住我的偏好”“收藏这个项目”“模拟成绩”“雅思还差多少”“截止日期”和“查看官网依据”。',
          ),
        )
    } catch (e) {
      notify(message(e))
    }
  }
  const count = catalog.filter((p) => p.verified_at).length
  const p = current
  const monitors = catalog.filter((x) => x.monitor)
  const failed = monitors.filter((x) => x.monitor!.status === 'failed')
  const changes = monitors.filter((x) => x.monitor!.status === 'changed')
  const matched = monitors.filter((x) => x.monitor!.status === 'matched')
  if (world && !monitor && !isFav)
    return (
      <World
        ctx={ctx}
        back={() => {
          showWorld(false)
          pick('')
          show(false)
        }}
      />
    )
  const needsReview = monitors.filter((x) => x.monitor!.status === 'needs_review')
  return (
    <>
      <section className="center">
        <Banner
          title={isFav ? t('我的收藏') : monitor ? t('官网监控') : t('选校中心')}
          sub={
            monitor
              ? t('已核实至少一项信息的项目 {count} / {total}', { count, total: catalog.length })
              : isFav
                ? (isEnglish() ? 'Saved programs · ' : '收藏项目 · ') +
                  catalog.filter((p) => p.favorite).length
                : isEnglish()
                  ? 'Shortlist · ' + catalog.length + ' master’s programs'
                  : 'Shortlist · ' + catalog.length + ' 个硕士项目'
          }
        >
          {!monitor && !isFav && <WorldButton open={() => showWorld(true)} />}
        </Banner>
        <div className="filter row">
          <label className="search">
            <Search />
            <input
              aria-label={t('搜索院校或项目')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('搜索院校、项目或专业方向')}
            />
            {query && (
              <button aria-label={t('清空搜索')} onClick={() => setQuery('')}>
                <X />
              </button>
            )}
          </label>
          {!monitor && (
            <button className="secondary" onClick={() => setModal('模拟')}>
              <FlaskConical />
              {t('模拟成绩')}
            </button>
          )}
        </div>
        <div className="row wrap filters">
          <select aria-label={t('地区')} value={region} onChange={(e) => setRegion(e.target.value)}>
            <option value="">{t('全部地区')}</option>
            {Array.from(new Set(catalog.map((p) => p.country)))
              .sort()
              .map((country) => (
                <option key={country} value={country}>
                  {isEnglish() ? country : regions[country] || country}
                </option>
              ))}
          </select>
          <select aria-label={t('方向')} value={field} onChange={(e) => setField(e.target.value)}>
            <option value="">{t('全部方向')}</option>
            {Object.entries(fields).map(([id, v]) => (
              <option key={id} value={id}>
                {t(v)}
              </option>
            ))}
          </select>
          <select aria-label={t('核验状态')} value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">{t('核验状态')}</option>
            {Object.entries(statusMap).map(([k, v]) => (
              <option value={k} key={k}>
                {t(v)}
              </option>
            ))}
          </select>
          <select aria-label={t('排序')} value={order} onChange={(e) => setOrder(e.target.value)}>
            <option value="match">{t('匹配优先')}</option>
            <option value="date">{t('截止日优先')}</option>
          </select>
        </div>
        {monitor && (
          <>
            <div className="monitor-stats">
              {(
                [
                  ['', t('全部项目'), catalog.length],
                  ['matched', t('原文一致'), matched.length],
                  ['changed', t('原文变化'), changes.length],
                  ['failed', t('检查失败'), failed.length],
                  ['needs_review', t('待补依据'), needsReview.length],
                ] as const
              ).map(([code, label, n]) => (
                <button key={code} aria-pressed={monitorFilter === code} onClick={() => watch(code)}>
                  <strong>{n}</strong>
                  {label}
                </button>
              ))}
            </div>
            <p className="hint">
              {t(
                '逐条比对官网引用原文。原文变化时暂停使用相关信息，等待人工复核。页面打不开时保留上次核验结论。',
              )}
            </p>
          </>
        )}
        {hyp && (
          <div className="notice row between simulation-summary">
            <span>
              {t('模拟中 ·')} {simulationChanges(data.profile, hyp)}
            </span>
            <button
              className="link"
              onClick={() => {
                setSim(null)
                setHyp(null)
                say('')
              }}
            >
              <Undo2 />
              {t('恢复真实成绩')}
            </button>
          </div>
        )}
        <div className="row between section-title">
          <h2>
            {monitor ? t('项目来源') : t('项目列表')} <small>{list.length}</small>
          </h2>
          <button className="link" disabled={compare.length < 2} onClick={() => setModal('对比')}>
            <ArrowLeftRight />
            {t('对比项目 (')}
            {compare.length}/3)
          </button>
        </div>
        {!list.length && (
          <Empty title={isFav ? t('没有符合条件的收藏') : t('没有找到符合条件的项目')}>
            <button
              className="link"
              onClick={() => {
                setRegion('')
                setQuery('')
                setFilter('')
                setField('')
                watch('')
                if (isFav) go('explore')
              }}
            >
              {isFav ? t('去选校中心') : t('清除筛选')}
            </button>
          </Empty>
        )}
        <div className="programs">
          {visible.map((row) => {
            const conditions = merge(row).checks
            const highlights = conditions.filter(
              (c) =>
                ['academic', 'tests', 'work', 'budget'].includes(c.field) &&
                (c.status === 'warning' ||
                  c.status === 'fail' ||
                  (c.status === 'pass' && ['academic', 'tests'].includes(c.field))),
            )
            const gaps = conditions.some((c) => c.field.startsWith('ielts') && c.status === 'warning')
              ? english(row, profile).filter((x) => x.status === 'warning')
              : []
            return (
              <article className={'program ' + (p === row && !closed ? 'selected' : '')} key={row.slug}>
                <button
                  className="program-main"
                  onClick={() => open(row)}
                  aria-label={
                    t('查看 ') +
                    [school(row), !isEnglish() && row.name_zh, row.name].filter(Boolean).join(' ')
                  }
                >
                  <Mark p={row} />
                  <span className="grow">
                    <span className="program-school">{school(row)}</span>
                    <ProgramName p={row} />
                    <span className="line-meta">
                      <span className={'status ' + row.status}>{t(statusMap[row.status])}</span>
                      {monitor && row.monitor && <span>{t(probeLabel[row.monitor.status])}</span>}
                      {row.next_deadline && (
                        <span>
                          <CalendarClock />
                          {row.next_deadline}
                        </span>
                      )}
                      {gaps.length > 0 ? (
                        <span className="warning">
                          {gaps[0].name} {gaps[0].label}
                        </span>
                      ) : row.ielts ? (
                        <span>
                          {t('雅思')} {row.ielts}
                        </span>
                      ) : null}
                    </span>
                    {!monitor &&
                      highlights.map((c) => (
                        <span key={c.field} className={'condition-line ' + c.status}>
                          {c.status === 'pass' ? <CircleCheck /> : <CircleAlert />}
                          {isEnglish()
                            ? catalogText(c.message)
                            : c.message
                                .split('。')
                                .filter(Boolean)
                                .slice(0, c.field === 'tests' && c.status !== 'pass' ? 2 : 1)
                                .join('。')}
                        </span>
                      ))}
                  </span>
                </button>
                <div className="end-actions">
                  <Action className="icon favorite" notify={notify} run={() => favorite(row)}>
                    <Bookmark fill={row.favorite ? 'currentColor' : 'none'} />
                    <span className="sr">
                      {row.favorite ? t('取消收藏') : t('收藏')}
                      {row.name}
                    </span>
                  </Action>
                  <label>
                    <input
                      type="checkbox"
                      checked={compare.includes(row.slug)}
                      disabled={compare.length >= 3 && !compare.includes(row.slug)}
                      onChange={(e) =>
                        setCompare(
                          e.target.checked
                            ? [...compare, row.slug]
                            : compare.filter((x) => x !== row.slug),
                        )
                      }
                    />{' '}
                    {t('对比')}
                  </label>
                </div>
              </article>
            )
          })}
        </div>
        {list.length > limit && (
          <button className="secondary wide" onClick={() => setLimit(limit + 120)}>
            {isEnglish() ? 'Show more' : '加载更多'} · {limit} / {list.length}
          </button>
        )}
      </section>
      {p && !closed && (
        <Pane
          title={monitor ? t('来源详情') : t('项目详情')}
          open={side}
          onClose={() => {
            hide(true)
            show(false)
          }}
        >
          <div className="row program-label">
            <Mark p={p} />
            <div className="grow">
              <span className="program-school">{school(p)}</span>
              <ProgramName p={p} />
            </div>
          </div>
          <div className="row between">
            <LinkOut href={p.url}>{t('项目官网')}</LinkOut>
            <Action className="link" run={() => favorite(p)} notify={notify}>
              <Bookmark fill={p.favorite ? 'currentColor' : 'none'} />
              {p.favorite ? t('已收藏') : t('收藏项目')}
            </Action>
          </div>
          {p.cycle_applicable === false && (
            <p className="warning">{t('所选学位或入学季尚待复核，当前项目条件仅供参考。')}</p>
          )}
          <div className="seg">
            {['条件匹配', '项目资料', '官网依据'].map((key) => (
              <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
                {t(key)}
              </button>
            ))}
          </div>
          {tab === '条件匹配' ? (
            <>
              <div className="row between">
                <h3>{hyp ? t('模拟成绩') : t('我的档案')}</h3>
                <button className="link" onClick={ctx.edit}>
                  {t('编辑档案')}
                </button>
              </div>
              <table className="fit">
                <thead>
                  <tr>
                    <th>{t('指标')}</th>
                    <th>{t('要求')}</th>
                    <th>{t('我的')}</th>
                    <th>{t('结果')}</th>
                  </tr>
                </thead>
                <tbody>
                  {english(p, profile).map((v) => (
                    <tr key={v.name}>
                      <td>{v.name}</td>
                      <td>{v.min}</td>
                      <td>{v.num}</td>
                      <td className={v.status}>{v.label}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {p.english_policy && <p className="hint">{catalogText(p.english_policy)}</p>}
              <h3>{t('学术与经历')}</h3>

              <div className="checks">
                {merge(p)
                  .checks.filter((c) => !['country', 'field', 'ielts', 'ielts_min'].includes(c.field))
                  .map((c, i) => (
                    <div key={i}>
                      <span className={c.status}>
                        {c.status === 'pass' ? (
                          <CircleCheck />
                        ) : c.status === 'warning' || c.status === 'fail' ? (
                          <CircleAlert />
                        ) : (
                          <CircleHelp />
                        )}
                      </span>
                      <div>
                        <b>{t(names[c.field] || c.field)}</b>
                        <p>{catalogText(c.message)}</p>
                      </div>
                    </div>
                  ))}
              </div>
            </>
          ) : tab === '官网依据' ? (
            <Proof
              p={p}
              reload={async () => {
                setSim(null)
                setHyp(null)
                say('')
                await ctx.reloadCatalog()
              }}
            />
          ) : (
            <>
              <dl>
                {[
                  [t('入学季'), p.cycle],
                  [t('学制'), p.duration_months ? t('{n} 个月', { n: p.duration_months }) : null],
                  [t('学费'), tuition(p)],
                  [
                    t('申请费'),
                    p.application_fee != null
                      ? (p.application_fee_currency || '') + ' ' + p.application_fee
                      : null,
                  ],
                  [t('推荐信'), p.reference_count ? t('{n} 封', { n: p.reference_count }) : null],
                  [t('下一截止日'), p.next_deadline],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v || t('待核实')}</dd>
                  </div>
                ))}
              </dl>
              <h3>
                {t('申请轮次')} {p.cycle && <small>{p.cycle}</small>}
              </h3>
              {p.deadlines.length ? (
                p.deadlines.map((d, i) => (
                  <p key={i}>
                    {catalogText(d.round)} · {d.date}
                  </p>
                ))
              ) : (
                <p>{t('请核对官网公布时间。')}</p>
              )}
              <h3>{t('课程参考')}</h3>
              {p.courses.slice(0, 12).map((c, i) => (
                <p key={i}>{typeof c === 'string' ? c : c.name}</p>
              ))}
              {p.evidence
                .filter((e) => e.field === 'courses' && e.status === 'unverified')
                .map((e) => (
                  <LinkOut key={e.url} href={e.url}>
                    {t('课程参考')} · {t('待核实')} {e.checked_at}
                  </LinkOut>
                ))}
              {!p.courses.length && <p>{t('暂无课程清单')}</p>}
              {p.warnings.map((w) => (
                <p key={w} className="hint">
                  {catalogText(w)}
                </p>
              ))}
            </>
          )}
          <div className="pane-footer">
            <Action className="primary wide" run={() => apply(p)} notify={notify}>
              {p.application_id ? (
                <>
                  <Check />
                  {t('查看我的申请')}
                </>
              ) : (
                <>
                  <Plus />
                  {t('加入我的申请')}
                </>
              )}
            </Action>
            {!monitor && (
              <AskButton
                key={p.slug}
                purpose="explore"
                seed={[
                  cmd || t('请根据以下已核实信息分析这个项目，列出还需要查证的内容。'),
                  school(p) + ' · ' + p.name,
                  catalogText(p.requirements),
                  catalogText(p.english_policy),
                  catalogText(p.test_policy),
                  p.next_deadline && t('下一轮截止 ') + p.next_deadline,
                ]
                  .filter(Boolean)
                  .join('\n')}
              />
            )}
            {!monitor && memory.length > 0 && !reply && (
              <button
                className="link"
                onClick={() => say(memory.map((m) => m.content).join(isEnglish() ? ', ' : '、'))}
              >
                {t('选校偏好 · {n} 条', { n: memory.length })}
              </button>
            )}
            {reply && (
              <p role="status" className="hint">
                {reply}
              </p>
            )}
            <form
              className="prompt"
              onSubmit={(e) => {
                e.preventDefault()
                void command()
              }}
            >
              <Sparkles />
              <input
                placeholder={t('规则助手 · 试试“雅思还差多少”')}
                aria-label={t('选校助手')}
                value={cmd}
                onChange={(e) => type(e.target.value)}
              />
              <button type="submit" aria-label={t('发送给选校助手')}>
                <ArrowUp />
              </button>
            </form>
          </div>
        </Pane>
      )}
      {note !== null && (
        <Dialog title={t('保存选校偏好')} onClose={() => record(null)}>
          <p>{t('将存入你的通用知识库，其他助手可引用。不会分享给其他学生，也不会直接更改档案。')}</p>
          <label>
            {t('偏好内容')}
            <textarea value={note} rows={4} onChange={(e) => record(e.target.value)} />
          </label>
          <Action
            className="primary wide"
            notify={notify}
            disabled={!note.trim()}
            run={async () => {
              await api('/memories', 'POST', {
                category: 'preference',
                title: t('选校偏好 · {value}', { value: note.trim().slice(0, 45) }),
                content: note.trim(),
              })
              record(null)
              bump((n) => n + 1)
              say(t('偏好已保存，可在知识库修改或删除。'))
            }}
          >
            {t('保存到知识库')}
          </Action>
        </Dialog>
      )}
      {modal === '模拟' && (
        <Simulation
          profile={profile}
          set={async (v) => {
            if (v.ielts != null && v.ielts_min > v.ielts) throw new Error(t('最低单项不能超过雅思总分'))
            const result = await api<Program[]>('/matches', 'POST', { profile: v })
            setSim(result)
            setHyp(v)
            say('')
            if (p) pick(p.slug)
          }}
          close={() => setModal('')}
        />
      )}
      {modal === '对比' && (
        <Compare
          close={() => setModal('')}
          programs={catalog.filter((row) => compare.includes(row.slug))}
        />
      )}
    </>
  )
}
