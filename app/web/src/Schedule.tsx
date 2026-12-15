'use client'
import { t as tr, isEnglish, runSummary } from './i18n'

import { useEffect, useRef, useState } from 'react'
import { Clock3, History } from 'lucide-react'
import { api, message } from './client'
import type { Shared } from './ui'

const titles = { briefing: '今日简报', favorite_deadlines: '收藏项目截止提醒' }
type Action = keyof typeof titles
type Receipt = {
  id: number
  local_day: string
  status: 'success' | 'failed'
  summary: string
  run_id: number | null
}
type Plan = { action: Action; time: string; enabled: boolean; history: Receipt[] }
type Props = Pick<Shared, 'notify' | 'refresh'> & { reloadRuns: () => void; disabled: boolean }
const endpoint = '/automations/schedules'

export function Schedule({ notify, refresh, reloadRuns, disabled }: Props) {
  const [plans, setPlans] = useState<Plan[]>()
  const [edits, edit] = useState<Partial<Record<Action, string>>>({})
  const [saving, save] = useState<Action>()
  const [error, report] = useState('')
  const [reload, retry] = useState(0)
  const version = useRef(0)
  const callbacks = useRef({ refresh, reloadRuns })
  const receipts = useRef<Partial<Record<Action, number>> | null>(null)
  const polling = plans?.some((plan) => plan.enabled)
  useEffect(() => {
    callbacks.current = { refresh, reloadRuns }
  }, [refresh, reloadRuns])

  function apply(rows: Plan[]) {
    const previous = receipts.current
    const latest = Object.fromEntries(rows.map((plan) => [plan.action, plan.history[0]?.id]))
    receipts.current = latest
    setPlans(rows)
    const added = rows.filter(
      (p) => previous && p.history[0]?.status === 'success' && previous[p.action] !== latest[p.action],
    )
    if (added.length) callbacks.current.reloadRuns()
    if (added.some((p) => p.action === 'favorite_deadlines')) {
      void callbacks.current.refresh().catch((e) => report(message(e)))
    }
  }

  useEffect(() => {
    if (saving) return
    let live = true
    async function load() {
      const request = ++version.current
      try {
        const rows = await api<Plan[]>(endpoint)
        if (live && request === version.current) {
          apply(rows)
          report('')
        }
      } catch (e) {
        if (live && request === version.current) report(message(e))
      }
    }
    if (!plans || reload) void load()
    function check() {
      if (document.visibilityState === 'visible') void load()
    }
    const timer = polling ? window.setInterval(check, 30000) : undefined
    document.addEventListener('visibilitychange', check)
    return () => {
      live = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [polling, reload, saving])

  async function change(plan: Plan, enabled: boolean, time: string) {
    if (saving || disabled) return
    version.current++
    save(plan.action)
    report('')
    try {
      const result = await api<Plan[]>(endpoint + '/' + plan.action, 'PUT', { enabled, time })
      apply(result)
      edit((state) => ({ ...state, [plan.action]: undefined }))
      notify(
        tr(titles[plan.action]) +
          (isEnglish() ? ' · ' : '') +
          (enabled ? (plan.enabled ? tr('时间已更新') : tr('每日计划已开启')) : tr('每日计划已暂停')),
      )
    } catch (e) {
      report(message(e))
    } finally {
      save(undefined)
    }
  }

  return (
    <section className="mail-plans" aria-label={tr('每日计划')}>
      <style>{styles}</style>
      <div className="mail-toolbar">
        <h2>{tr('每日计划')}</h2>
        <span className="mail-clock">
          <Clock3 size={15} />
          {tr('香港时间 · UTC+8')}{' '}
        </span>
      </div>
      <p>
        {tr(
          '开启后每天运行一次。若今天已过设定时间，将补跑今天尚未执行的计划。桌面版关闭期间暂停，重新打开后只补当天。',
        )}{' '}
      </p>
      {error && (
        <div role="alert" className="mail-notice">
          {error}
          <button type="button" className="link" onClick={() => retry((n) => n + 1)}>
            {tr('重新读取')}{' '}
          </button>
        </div>
      )}
      {!plans && !error && <p role="status">{tr('正在读取计划…')}</p>}
      {plans?.map((plan) => {
        const { action, history, enabled } = plan
        const title = tr(titles[action]),
          time = edits[action] ?? plan.time
        const changed = plan.time !== time
        const blocked = disabled || !!saving
        const failed = history[0]?.status === 'failed'
        return (
          <div className="mail-plan" key={action}>
            <div className="mail-plan-main">
              <div className="mail-plan-title">
                <strong>{title}</strong>
                <small>
                  {enabled
                    ? tr('每天 {time} 运行', { time: plan.time })
                    : history.length
                      ? tr('计划已暂停')
                      : tr('默认关闭')}
                </small>
              </div>
              <div className="mail-plan-tools">
                <input
                  type="time"
                  aria-label={tr('{task}运行时间', { task: title })}
                  value={time}
                  disabled={blocked}
                  onChange={(e) => edit({ ...edits, [action]: e.currentTarget.value })}
                />
                {enabled && changed && (
                  <button
                    type="button"
                    className="link"
                    disabled={blocked || !time}
                    onClick={() => void change(plan, true, time)}
                  >
                    {tr('保存时间')}{' '}
                  </button>
                )}
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={tr('{task}每日计划', { task: title })}
                  disabled={blocked || (!enabled && !time)}
                  className="mail-plan-switch"
                  onClick={() => void change(plan, !enabled, enabled ? plan.time : time)}
                >
                  <span />
                  {saving === action ? tr('保存中') : enabled ? tr('暂停') : tr('开启')}
                </button>
              </div>
            </div>
            {history.length > 0 && (
              <details className="mail-plan-receipts">
                <summary data-failed={failed}>
                  <History size={14} />
                  {history[0].local_day} {failed ? tr('运行失败') : tr('运行成功')}{' '}
                  {tr('· 查看记录')}{' '}
                </summary>
                <ol>
                  {history.map((entry) => (
                    <li key={entry.id}>
                      <strong data-failed={entry.status === 'failed'}>
                        {entry.local_day} · {entry.status === 'success' ? tr('成功') : tr('失败')}
                      </strong>
                      <span>{runSummary(entry.summary)}</span>
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </div>
        )
      })}
    </section>
  )
}

const styles = `
.mail-plans{margin:22px 5px 18px}
.mail-plans .mail-toolbar{margin:0 0 8px}
.mail-plans h2{margin:0}
.mail-plans>p{color:var(--muted);font-size:13px;line-height:1.65;margin:0 0 8px}
.mail-plan{padding:14px 0}
.mail-plan+.mail-plan{border-top:1px solid var(--line)}
.mail-plan-main,.mail-plan-tools,.mail-plan-switch,.mail-plan-receipts summary{display:flex;align-items:center;gap:10px}
.mail-plan-main{justify-content:space-between;flex-wrap:wrap}
.mail-plan-title{display:grid;font-size:15px;gap:3px}
.mail-plan-tools{flex-wrap:wrap}
.mail-plan-tools input{background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:9px;font-size:14px;padding:6px 8px;max-width:135px}
.mail-plan-tools button{color:var(--blue);font-size:13px;min-height:36px;padding:0 4px}
.mail-plan-tools .mail-plan-switch{color:var(--ink);gap:6px;min-width:80px}
.mail-plan-switch span{width:36px;height:22px;background:color-mix(in srgb,var(--muted) 54%,var(--panel));padding:3px;border-radius:12px}
.mail-plan-switch span:before{display:block;content:'';width:16px;height:16px;border-radius:50%;background:white;box-shadow:0 1px 3px #0002}
.mail-plan-switch[aria-checked=true] span{background:var(--blue)}
.mail-plan-switch[aria-checked=true] span:before{transform:translateX(14px)}
.mail-plan-receipts{font-size:13px;color:var(--muted);margin-top:6px}
.mail-plan-receipts summary{cursor:pointer;color:var(--blue);gap:5px;min-height:26px}
.mail-plan-receipts ol{list-style:none;padding:0 12px;margin:4px 0;background:var(--mail-soft);border-radius:10px}
.mail-plan-receipts li{padding:9px 0;display:grid;gap:4px;line-height:1.6}
.mail-plan-receipts li+li{border-top:1px solid var(--line)}
.mail-plan-receipts strong{color:var(--ink)}
.mail-plan-receipts [data-failed=true]{color:var(--mail-danger)}
`
