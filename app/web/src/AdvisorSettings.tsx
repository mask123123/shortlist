import { useEffect, useState, useRef } from 'react'
import { MessageCircle, ShieldCheck } from 'lucide-react'
import { api, fields, school, stages } from './client'
import { isEnglish, t } from './i18n'
import { formatIntake, regions, subjects } from './onboarding/Goals'
import { Action, type Shared } from './ui'

type Advisor = {
  local?: boolean
  phone: string | null
  url?: string
  can_sync?: boolean
  linked?: boolean
  live?: boolean
  programs?: string[]
  preferences?: string[]
}

export default function AdvisorSettings({ data, notify, edit }: Shared) {
  const en = isEnglish()
  const [advisor, setAdvisor] = useState<Advisor>()
  const [reply, setReply] = useState('')
  const choices = useRef<HTMLDetailsElement>(null)
  const [live, setLive] = useState(false)
  const [prefs, setPrefs] = useState<string[]>([])
  const [major, setMajor] = useState(false)
  const [gpa, setGpa] = useState(false)
  const [target, setTarget] = useState('')
  const [selected, select] = useState<string[]>([])
  const [code, setCode] = useState('')
  const [consent, allow] = useState(false)
  const [sent, setSent] = useState(false)
  const { profile, applications, programs } = data
  const rows = applications.flatMap((app) => {
    const { slug } = app
    let status = app.status
    if (!['offer', 'rejected', 'withdrawn'].includes(status)) {
      if (app.decision_status && ['offer', 'rejected', 'withdrawn'].includes(app.decision_status))
        status = app.decision_status
      else if (status === 'interview' || (app.interview_status && app.interview_status !== 'none'))
        status = 'interview'
      else if (['submitted', 'confirmed'].includes(app.submission_status || '')) status = 'submitted'
    }
    const p = programs.find((item) => item.slug === slug)
    return p && !p.qs_rank && !p.personal && stages[status] ? [{ p, status }] : []
  })
  const progress = rows.filter(({ p }) => selected.includes(p.slug))
  const canShareGpa = profile.gpa != null && profile.gpa_scale === 4
  const labels = (items: string[] | undefined, dict: Record<string, string>) =>
    items?.map((item) => (en ? item : dict[item] || item)).join(' / ')
  const options = [
    ['countries', en ? 'Regions' : '地区偏好', labels(profile.countries, regions)],
    ['fields', en ? 'Study fields' : '申请方向', labels(profile.fields, subjects)],
    [
      'budget',
      en ? 'Total tuition limit' : '全程学费上限',
      profile.budget != null ? [profile.budget_currency, profile.budget.toLocaleString()].join(' ') : '',
    ],
    ['major', en ? 'Undergraduate major' : '本科专业', profile.major],
    [
      'grades',
      en ? 'Academic grades' : '学业成绩',
      [
        profile.gpa != null ? [profile.gpa, profile.gpa_scale].filter((v) => v != null).join(' / ') : '',
        profile.academic_grade,
        profile.honours,
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    [
      'english',
      en ? 'English scores' : '英语成绩',
      [
        profile.ielts != null && 'IELTS ' + profile.ielts,
        profile.toefl != null && 'TOEFL ' + profile.toefl,
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    ['intake', en ? 'Intake' : '入学季', profile.intake && formatIntake(profile.intake)],
  ] as const
  function refresh() {
    api<Advisor>('/sharing')
      .then((result) => {
        setAdvisor(result)
        setPrefs(result.preferences || [])
        select(result.programs || [])
        setLive(!!result.live)
      })
      .catch(() => setAdvisor({ phone: null }))
  }
  useEffect(refresh, [])
  const runLocal = async (command: string) => {
    const result = await api('/sharing/local', 'POST', { command })
    if (command === 'LINK') {
      setCode(result.code)
      setSent(false)
      allow(false)
      setReply('')
      if (choices.current) choices.current.open = true
    } else setReply(result.reply)
  }
  const submit = async () => {
    try {
      await api('/sharing', 'POST', {
        code,
        consent,
        live: live && progress.length > 0,
        preferences: prefs,
        fields: {
          ...(!prefs.length && major && { undergrad_major: profile.major }),
          ...(!prefs.length && gpa && canShareGpa && { gpa: profile.gpa }),
          ...(!prefs.length && target && { target_field: target }),
          ...(progress.length && {
            applications: progress.map(({ p, status }) => ({ slug: p.slug, stage: status })),
          }),
        },
      })
      setReply('')
      setSent(true)
      if (advisor?.local && choices.current) choices.current.open = false
      refresh()
    } catch (e) {
      if ((e as { status?: number }).status === 409) {
        notify(en ? 'Disconnect the previous account first.' : '请先解除原账号绑定。')
        return
      }
      notify(
        (e as { status?: number }).status === 403
          ? en
            ? 'Code invalid or expired. Text LINK again.'
            : '配对码无效或已过期，请重新发送 LINK。'
          : en
            ? 'Could not confirm sharing. Check your selections and service.'
            : '未能确认共享，请检查选项与服务状态。',
      )
    } finally {
      setCode('')
      allow(false)
    }
  }
  return (
    <section className="advisor-settings">
      <div className="row between wrap">
        <h2>
          <MessageCircle />
          {en ? 'iMessage advisor' : 'iMessage 顾问'}
        </h2>
        {advisor?.url && (
          <a className="link" href={advisor.url} target="_blank" rel="noreferrer">
            {en ? 'Try Shortlist ↗' : '体验选校顾问 ↗'}
          </a>
        )}
      </div>
      {advisor?.linked && (
        <div className="row wrap between">
          <strong>
            {advisor.preferences?.length
              ? en
                ? 'Connected · live preferences'
                : '已连接 · 实时选校偏好'
              : advisor.live
                ? en
                  ? 'Connected · live progress'
                  : '已连接 · 实时进度'
                : en
                  ? 'Connected · snapshot'
                  : '已连接 · 快照'}{' '}
            {!!advisor.programs?.length &&
              (en
                ? ' · ' + advisor.programs.length + ' programs'
                : ' · ' + advisor.programs.length + ' 个项目')}
            {!!advisor.preferences?.length && advisor.live && (en ? ' · live progress' : ' · 实时进度')}
          </strong>
          <Action
            className="secondary"
            notify={notify}
            run={async () => {
              await api('/sharing', 'DELETE')
              setSent(false)
              allow(false)
              setCode('')
              setReply('')
              setLive(false)
              select([])
              setMajor(false)
              setGpa(false)
              setTarget('')
              refresh()
              notify(en ? 'Sharing revoked.' : '已撤销共享。')
            }}
          >
            {en ? 'Disconnect' : '解除绑定'}
          </Action>
        </div>
      )}
      {advisor?.local ? (
        <>
          <p>
            {en
              ? 'Local test · No messages leave this computer. LINK fills a one-time code. Confirming replaces your previous selections. Try START or STATUS.'
              : '本机联调 · 不发送真实短信。点击 LINK 自动填入一次性配对码。确认后会替换上次的共享内容，可试选校和查进度。'}
          </p>
          <div className="row wrap">
            <Action className="secondary" run={() => runLocal('LINK')} notify={notify}>
              LINK
            </Action>
            {advisor.linked && (
              <>
                <Action className="secondary" run={() => runLocal('START')} notify={notify}>
                  {en ? 'START' : 'START 选校'}
                </Action>
                <Action
                  className="secondary"
                  run={() => runLocal(en ? 'STATUS' : '进度')}
                  notify={notify}
                >
                  {en ? 'STATUS' : 'STATUS 查进度'}
                </Action>
              </>
            )}
          </div>
          {reply && (
            <p className="advisor-choices" aria-live="polite" style={{ whiteSpace: 'pre-wrap' }}>
              {reply}
            </p>
          )}
        </>
      ) : (
        <>
          <p>
            {en
              ? 'Text LINK in a direct chat. Choose what to share below. A new selection replaces the previous one, including any CV summary.'
              : '私聊发送 LINK，再选择要共享的内容。新授权会替换上一次共享的全部信息，包括旧简历摘要。'}
          </p>
          {advisor?.phone ? (
            <a className="link" href={'sms:' + advisor.phone + '?&body=LINK'}>
              {en ? 'Text LINK to ' : '发送 LINK 至 '}
              {advisor.phone}
            </a>
          ) : (
            advisor && (
              <p className="hint">
                {en
                  ? 'Linq pairing is unavailable here. You can preview your selections.'
                  : '当前环境未开放 Linq 配对，可以预览共享选项。'}
              </p>
            )
          )}
        </>
      )}
      <details ref={choices}>
        <summary>{en ? 'Choose what to share' : '选择共享内容'}</summary>
        <div
          className="advisor-choices"
          onChange={() => {
            allow(false)
            setSent(false)
          }}
        >
          <div className="row wrap between">
            <strong>
              {advisor?.can_sync
                ? en
                  ? 'Live preferences'
                  : '实时选校偏好'
                : en
                  ? 'Academic background'
                  : '学术背景'}
            </strong>
            <button className="link" aria-label={en ? 'Update profile' : '更新背景'} onClick={edit}>
              {en ? 'Update profile' : '更新背景'}
            </button>
          </div>
          {advisor?.can_sync && (
            <>
              <small>
                {en
                  ? 'The advisor reads the latest saved selections until you disconnect. START refreshes your list. Chat changes stay in chat.'
                  : '绑定期间，顾问按需读取所选项的最新保存值。发送 START 刷新选校，聊天中的修改不会写回档案。'}
              </small>
              <button
                type="button"
                className="link"
                style={{ justifySelf: 'start' }}
                onClick={() => {
                  setPrefs(prefs.length === options.length ? [] : options.map(([key]) => key))
                  allow(false)
                  setSent(false)
                }}
              >
                {prefs.length === options.length
                  ? en
                    ? 'Clear preferences'
                    : '取消全选'
                  : en
                    ? 'Select all preferences'
                    : '全选偏好'}
              </button>
              {options.map(([key, title, value]) => (
                <label key={key} className="row">
                  <input
                    type="checkbox"
                    checked={prefs.includes(key)}
                    onChange={(e) =>
                      setPrefs(e.target.checked ? [...prefs, key] : prefs.filter((k) => k !== key))
                    }
                  />
                  <span>
                    {title} · {value || (en ? 'Empty · updates when saved' : '未填写，保存后生效')}
                  </span>
                </label>
              ))}
            </>
          )}
          {!prefs.length && (
            <>
              {advisor?.can_sync && (
                <strong>{en ? 'Or share a one-time snapshot' : '或仅共享一次快照'}</strong>
              )}
              {profile.major && (
                <label className="row">
                  <input type="checkbox" checked={major} onChange={(e) => setMajor(e.target.checked)} />
                  {en ? 'Major' : '本科专业'} · {profile.major}
                </label>
              )}
              {canShareGpa ? (
                <label className="row">
                  <input type="checkbox" checked={gpa} onChange={(e) => setGpa(e.target.checked)} />
                  GPA · {profile.gpa} / 4
                </label>
              ) : (
                <small>
                  {en
                    ? 'Snapshots only support a confirmed 4.0 GPA.'
                    : '一次性快照仅支持已确认采用 4 分制的 GPA。'}
                </small>
              )}
              <label className="row wrap">
                {en ? 'Target field' : '目标方向'}
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">{en ? 'Keep private' : '不共享'}</option>
                  {Object.entries(fields).map(([id, name]) => (
                    <option key={id} value={id}>
                      {en ? id : name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <strong>
            {en ? 'Catalog applications' : '选校库申请进度'} · {progress.length}/5
          </strong>
          {rows.length === 0 && (
            <small>
              {en
                ? 'Add a program from the Shortlist catalog to share its stage.'
                : '从 Shortlist 选校库添加申请后，可在这里选择共享进度。'}
            </small>
          )}
          {rows.map(({ p, status }) => (
            <label key={p.slug} className="row">
              <input
                type="checkbox"
                checked={selected.includes(p.slug)}
                disabled={progress.length >= 5 && !selected.includes(p.slug)}
                onChange={(e) =>
                  select(e.target.checked ? [...selected, p.slug] : selected.filter((s) => s !== p.slug))
                }
              />
              <span>
                {school(p)} · {p.name} · {t(stages[status])}
              </span>
            </label>
          ))}
          {advisor?.can_sync && progress.length > 0 && (
            <label className="row">
              <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
              {en
                ? 'Allow STATUS to read the latest stages of these applications until I disconnect.'
                : '允许顾问在我查询进度时读取所选项目的最新状态，直到我解除绑定。'}
            </label>
          )}
        </div>
        <p>
          <ShieldCheck size={15} />{' '}
          {en
            ? 'Essays, files and contact details stay private. START for recommendations, STATUS for progress, UNLINK to revoke.'
            : '文书、附件和联系方式不共享。发送 START 选校，「进度」查状态，UNLINK 撤销。'}
        </p>
        {(advisor?.phone || advisor?.local) && (
          <>
            <label className="block-label">
              {en ? 'One-time code · 10 min' : '一次性配对码 · 10 分钟有效'}
              <input
                type="password"
                autoComplete="off"
                placeholder="SL-…"
                value={code}
                onChange={(e) => setCode(e.target.value.trim().toUpperCase())}
              />
            </label>
            <label className="row">
              <input type="checkbox" checked={consent} onChange={(e) => allow(e.target.checked)} />
              {advisor.local
                ? en
                  ? 'Use the selected items for this local test.'
                  : '同意使用所选信息进行本机联调。'
                : en
                  ? 'I own this iMessage account and agree to share the selected items.'
                  : '确认这是我的 iMessage 账号，同意共享以上所选信息。'}
            </label>
            <Action
              className="primary"
              notify={notify}
              run={submit}
              disabled={
                !consent ||
                !/^SL-[A-F0-9]{32}$/.test(code) ||
                !(prefs.length || major || gpa || target || progress.length)
              }
            >
              {prefs.length
                ? en
                  ? 'Connect preferences'
                  : '授权并同步'
                : live && progress.length
                  ? en
                    ? 'Connect live progress'
                    : '连接实时进度'
                  : en
                    ? 'Share snapshot'
                    : '共享快照'}
            </Action>
            {sent && (
              <p role="status">
                {prefs.length
                  ? en
                    ? 'Connected. Try START.'
                    : '已连接，发送 START 选校。'
                  : advisor.local
                    ? en
                      ? 'Ready. Try STATUS above.'
                      : '已连接，点击上方 STATUS 查询。'
                    : en
                      ? 'Shared. Text STATUS in iMessage to check.'
                      : '已共享，可在 iMessage 发送「进度」查看。'}
              </p>
            )}
          </>
        )}
      </details>
    </section>
  )
}
