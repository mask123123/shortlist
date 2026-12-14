'use client'
import { t, isEnglish } from '../i18n'

import { useState } from 'react'
import {
  ChevronRight,
  ListChecks,
  MailCheck,
  PencilLine,
  Plus,
  GraduationCap,
  Trash2,
} from 'lucide-react'
import { api, type Application, message } from '../client'
import './tracker.css'

type TrackerProps = { app: Application; refresh: () => Promise<void>; notify: (text: string) => void }
const statuses = {
  submission_status: ['申请递交', { draft: '未递交', submitted: '已提交', confirmed: '学校已确认' }],
  materials_status: [
    '申请材料',
    { review: '待核实', pending: '待准备', partial: '部分齐备', complete: '已齐备' },
  ],
  payment_status: ['申请费', { review: '待核实', pending: '待缴费', paid: '已缴费', waived: '已豁免' }],
  interview_status: [
    '面试',
    { none: '暂无安排', invited: '收到邀请', scheduled: '时间已定', completed: '已完成' },
  ],
  decision_status: [
    '申请结果',
    {
      verbal: '口头录取 · 待正式信',
      pending: '待公布',
      waitlisted: '候补',
      offer: '已录取',
      rejected: '未录取',
      withdrawn: '已撤回',
    },
  ],
} as const
type Progress = Record<keyof typeof statuses | 'application_number', string>
const recStates = { planned: '待邀请', invited: '已邀请', submitted: '已提交', received: '学校已收到' }
const offerStates = {
  pending: '待决定',
  accepted: '已接受',
  declined: '已放弃',
  expired: '已过期',
  review: '接受情况待核实',
}
const offerKinds = {
  conditional: '有条件录取',
  unconditional: '无条件录取',
  formal: '正式录取',
  verbal: '口头录取 · 待正式信',
}
type RowBase = { id: number; application_id: number; notes: string; deadline: string | null }
type Recommender = RowBase & { name: string; email: string; status: keyof typeof recStates }
type Offer = RowBase & {
  kind: keyof typeof offerKinds
  status: keyof typeof offerStates
  deposit: number | null
  currency: string
  conditions: string
}
type Row = Recommender | Offer
type Group = 'recommenders' | 'offers'
type SharedProps = Pick<TrackerProps, 'notify' | 'refresh'>

async function updated({ refresh, notify }: SharedProps, msg: string) {
  try {
    await refresh()
    notify(msg)
  } catch {
    notify(msg + t('。其他页面未能刷新，请稍后重新加载。'))
  }
}
function options(map: Record<string, string>) {
  return Object.entries(map).map(([code, label]) => (
    <option key={code} value={code}>
      {t(label)}
    </option>
  ))
}
function ProgressPanel({ app, refresh, notify }: TrackerProps) {
  const initial: Progress = {
    application_number: '',
    submission_status: 'draft',
    materials_status: 'pending',
    payment_status: 'pending',
    interview_status: 'none',
    decision_status: 'pending',
  }
  const original = app as Application & Partial<Progress>
  for (const k of Object.keys(initial) as (keyof Progress)[]) initial[k] = original[k] ?? initial[k]
  const [delta, setDelta] = useState<Partial<Progress>>({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const values = { ...initial, ...delta }
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (pending) return
    setPending(true)
    setError('')
    try {
      await api('/applications/' + app.id, 'PATCH', delta)
      await updated({ refresh, notify }, t('申请进度已保存'))
      setDelta({})
    } catch (err) {
      setError(message(err))
    } finally {
      setPending(false)
    }
  }
  return (
    <details>
      <summary>
        <ListChecks size={17} />
        {t('独立进度')}
        <ChevronRight size={16} />
      </summary>
      <form onSubmit={submit}>
        <p>{t('分别记录学校系统中的实际情况。修改一项不会改变其他状态或递交申请。')}</p>
        <fieldset disabled={pending}>
          <label>
            {t('申请编号')}
            <input
              maxLength={128}
              value={values.application_number}
              onChange={(e) => setDelta({ ...delta, application_number: e.target.value })}
              placeholder={t('学校分配的编号')}
            />
          </label>
          <div className="tr-grid">
            {(Object.keys(statuses) as (keyof typeof statuses)[]).map((k) => {
              const [label, items] = statuses[k]
              return (
                <label key={k}>
                  {t(label)}
                  <select
                    value={values[k]}
                    onChange={(e) => setDelta({ ...delta, [k]: e.target.value })}
                  >
                    {options(items)}
                  </select>
                </label>
              )
            })}
          </div>
          {error && <p role="alert">{error}</p>}
          <div className="tr-actions">
            {Object.keys(delta).length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setDelta({})
                  setError('')
                }}
              >
                {t('撤销修改')}
              </button>
            )}
            <button
              className="tr-primary"
              aria-label={pending ? t('保存中…') : t('保存进度')}
              type="submit"
              disabled={!Object.keys(delta).length}
            >
              {pending ? t('保存中…') : t('保存进度')}
            </button>
          </div>
        </fieldset>
      </form>
    </details>
  )
}

function RecordEditor({
  row,
  group,
  save,
  cancel,
  busy,
  error,
}: {
  row: Row | null
  group: Group
  save: (values: Record<string, unknown>) => Promise<void>
  cancel: () => void
  busy: boolean
  error: string
}) {
  const person = row && 'name' in row ? row : null
  const offer = row && 'kind' in row ? row : null
  const isRec = group === 'recommenders'
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const values: Record<string, unknown> = Object.fromEntries(data.entries())
    values.deadline = values.deadline || null
    if (!isRec) values.deposit = values.deposit === '' ? null : values.deposit
    await save(values)
  }
  return (
    <form onSubmit={submit} className="tr-record-form">
      <fieldset disabled={busy}>
        <strong>
          {isRec
            ? row
              ? t('编辑推荐人')
              : t('新增推荐人')
            : row
              ? t('编辑录取记录')
              : t('新增录取记录')}
        </strong>
        {isRec ? (
          <>
            <label>
              {t('推荐人姓名')}
              <input
                name="name"
                defaultValue={person?.name}
                placeholder={t('请填写姓名')}
                required
                maxLength={255}
                pattern=".*\S.*"
              />
            </label>
            <label>
              {t('联系邮箱')}
              <input
                type="email"
                name="email"
                defaultValue={person?.email}
                placeholder={t('选填')}
                maxLength={320}
              />
            </label>
            <label>
              {t('推荐报告状态')}
              <select name="status" defaultValue={person?.status || 'planned'}>
                {options(recStates)}
              </select>
            </label>
          </>
        ) : (
          <>
            <div className="tr-grid">
              <label>
                {t('录取类型')}
                <select name="kind" defaultValue={offer?.kind || 'conditional'}>
                  {options(offerKinds)}
                </select>
              </label>
              <label>
                {t('接受状态')}
                <select name="status" defaultValue={offer?.status || 'pending'}>
                  {options(offerStates)}
                </select>
              </label>
            </div>
            <div className="tr-grid">
              <label>
                {t('留位费')}
                <input
                  type="number"
                  name="deposit"
                  min={0}
                  max="99999999999999.99"
                  step=".01"
                  placeholder={t('待核实')}
                  defaultValue={offer?.deposit ?? ''}
                />
              </label>
              <label>
                {t('币种')}
                <select name="currency" defaultValue={offer?.currency || ''}>
                  <option value="">{t('待核实')}</option>
                  {Array.from(
                    new Set([
                      'HKD',
                      'SGD',
                      'CNY',
                      'GBP',
                      'USD',
                      'EUR',
                      'AUD',
                      'CAD',
                      'CHF',
                      'JPY',
                      offer?.currency,
                    ]),
                  )
                    .filter(Boolean)
                    .map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                </select>
              </label>
            </div>
            <label>
              {t('录取条件')}
              <textarea
                name="conditions"
                placeholder={t('如最终成绩单、毕业证明')}
                rows={2}
                maxLength={20000}
                defaultValue={offer?.conditions}
              />
            </label>
          </>
        )}
        <label>
          {isRec ? t('推荐截止日') : t('接受截止日')}
          <input type="date" name="deadline" defaultValue={row?.deadline || ''} />
        </label>
        <label>
          {t('备注')}
          <textarea
            name="notes"
            rows={2}
            maxLength={20000}
            defaultValue={row?.notes}
            placeholder={isRec ? t('如邀请或学校确认日期') : t('如留位费回执与后续安排')}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="tr-actions">
          <button type="button" onClick={cancel}>
            {t('取消')}
          </button>
          <button type="submit" className="tr-primary">
            {busy ? t('保存中…') : isRec ? t('保存推荐人') : t('保存录取记录')}
          </button>
        </div>
      </fieldset>
    </form>
  )
}
function Summary({ row }: { row: Row }) {
  const person = 'name' in row
  return (
    <>
      <div className="tr-title">
        <strong>{person ? row.name : t(offerKinds[row.kind])}</strong>
        <span>{t(person ? recStates[row.status] : offerStates[row.status])}</span>
      </div>
      {person ? (
        row.email && <p>{row.email}</p>
      ) : (
        <>
          <p>
            {t('留位费')}{' '}
            {row.deposit === null
              ? t('待核实')
              : (row.currency || t('币种待核实')) +
                ' ' +
                Number(row.deposit).toLocaleString(isEnglish() ? 'en' : 'zh-CN', {
                  maximumFractionDigits: 2,
                })}
          </p>
          {row.conditions && (
            <p>
              {t('条件')}　{row.conditions}
            </p>
          )}
        </>
      )}
      {row.notes && <p>{row.notes}</p>}
    </>
  )
}
function Records({ app, refresh, notify, group }: TrackerProps & { group: Group }) {
  const rec = group === 'recommenders'
  const label = rec ? t('推荐人') : t('录取记录')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [editor, setEditor] = useState<Row | null | undefined>()
  const [confirm, setConfirm] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  async function load() {
    if (loading || busy) return
    setLoading(true)
    setError('')
    try {
      setRows(await api<Row[]>('/' + group + '?application_id=' + app.id))
    } catch (err) {
      setError(message(err))
    } finally {
      setLoading(false)
    }
  }
  function close() {
    setConfirm(undefined)
    setEditor(undefined)
    setError('')
  }
  async function mutate(payload?: Record<string, unknown>) {
    if (busy || !rows) return
    const id = confirm ?? editor?.id
    const method = confirm ? 'DELETE' : editor ? 'PATCH' : 'POST'
    if (method !== 'POST' && !id) return
    setBusy(true)
    setError('')
    try {
      const record = await api<Row>(
        '/' + group + (id ? '/' + id : ''),
        method,
        method === 'POST' ? { ...payload, application_id: app.id } : payload,
      )
      const rest = rows.filter((row) => row.id !== id)
      setRows(confirm ? rest : [record, ...rest])
      close()
      await updated(
        { refresh, notify },
        confirm ? t('{record}已删除', { record: label }) : t('{record}已保存', { record: label }),
      )
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && rows === null) void load()
      }}
    >
      <summary>
        {rec ? <MailCheck size={17} /> : <GraduationCap size={17} />}
        {rec ? t('推荐人矩阵') : t('Offer 记录')}
        {rows && rows.length > 0 && (
          <span>
            {rec
              ? t('学校已收 {count}/{total}', {
                  count: rows.filter((r) => r.status === 'received').length,
                  total: rows.length,
                })
              : t('{n} 份', { n: rows.length })}
          </span>
        )}
        <ChevronRight size={16} />
      </summary>
      <div className="tr-records">
        <p>
          {rec
            ? t('仅跟进本项目的推荐信。记录状态不会发送邀请或催交。')
            : t('仅记录已收到的录取信。不会向学校回复、付款或变更申请结果。')}
        </p>
        {loading && <p role="status">{t('正在读取…')}</p>}
        {error && editor === undefined && !confirm && (
          <p role="alert">
            {error}{' '}
            <button type="button" onClick={load}>
              {t('重试')}
            </button>
          </p>
        )}
        {rows?.length === 0 && editor === undefined && (
          <p>{rec ? t('还没有推荐人。') : t('还没有录取记录。')}</p>
        )}
        {rows?.map((row) =>
          editor?.id === row.id ? (
            <RecordEditor
              key={'edit' + row.id}
              row={row}
              group={group}
              save={mutate}
              cancel={close}
              busy={busy}
              error={error}
            />
          ) : (
            <div className="tr-entry" key={row.id}>
              <Summary row={row} />
              {confirm === row.id ? (
                <div className="tr-confirm">
                  <p>
                    {rec
                      ? t('删除这条推荐人记录？此操作无法撤销。')
                      : t('删除这条录取记录？此操作无法撤销。')}
                  </p>
                  {error && <p role="alert">{error}</p>}
                  <div className="tr-actions">
                    <button type="button" disabled={busy} onClick={close}>
                      {t('取消')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className="tr-remove"
                      onClick={() => void mutate()}
                    >
                      {t('确认删除')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="tr-actions">
                  <small>
                    {row.deadline ? t('{date} 截止', { date: row.deadline }) : t('截止日待定')}
                  </small>
                  <button
                    type="button"
                    disabled={busy || editor !== undefined || !!confirm}
                    onClick={() => setEditor(row)}
                  >
                    <PencilLine size={13} />
                    {t('编辑')}
                  </button>
                  <button
                    type="button"
                    disabled={busy || editor !== undefined || !!confirm}
                    onClick={() => setConfirm(row.id)}
                  >
                    <Trash2 size={13} />
                    {t('删除')}
                  </button>
                </div>
              )}
            </div>
          ),
        )}
        {editor === null ? (
          <RecordEditor
            row={null}
            group={group}
            save={mutate}
            cancel={close}
            busy={busy}
            error={error}
          />
        ) : (
          rows &&
          editor === undefined &&
          !confirm && (
            <button type="button" className="tr-add" onClick={() => setEditor(null)} disabled={busy}>
              <Plus size={15} />
              {rec ? t('添加推荐人') : t('添加录取记录')}
            </button>
          )
        )}
      </div>
    </details>
  )
}

export default function Tracker(props: TrackerProps) {
  return (
    <div key={props.app.id} className="sl-tracker">
      <ProgressPanel {...props} />
      <Records {...props} group="recommenders" />
      <Records {...props} group="offers" />
    </div>
  )
}
