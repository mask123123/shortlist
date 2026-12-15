'use client'
import { t } from '../i18n'

import { useCallback, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, LoaderCircle, X } from 'lucide-react'
import { LanguagePicker } from '../LanguagePicker'
import Goals, { localized, regions, subjects, type GoalsData } from './Goals'
import FilePicker from './FilePicker'
import Review, { keys, ranges, resolve, validate, type Decisions } from './Review'
import { readMaterial, maxBatchBytes, type Material, type Reading } from './materials'
import type { Source } from './extraction'
import { dedupeSelected, destination, IgnoredMaterial } from '../filing'
import type { Account, Material as StoredMaterial } from '../client'
import AutoFill, { useAutoFill } from './AutoFill'
import './onboarding.css'

type Props = {
  initial: Record<string, any>
  onSave: (profile: Record<string, any>, files: File[]) => Promise<void>
  onExit: () => void
  editing?: boolean
  user?: Account
  storedFiles?: StoredMaterial[]
}
function arrayOf(values: unknown, dict: Record<string, string>) {
  return Array.from(
    new Set(
      (Array.isArray(values) ? values : [])
        .filter((s) => typeof s === 'string' && s.trim())
        .map((s) => localized(s, dict)),
    ),
  )
}
const headings = ['申请目标', '导入资料', '确认档案']

export default function Onboarding({
  initial,
  onSave,
  onExit,
  editing = false,
  user,
  storedFiles,
}: Props) {
  const [step, setStep] = useState(editing ? 2 : 0)
  const [goals, setGoals] = useState<GoalsData>(() => ({
    intake: initial.intake || '2027 Fall',
    target_degree: initial.target_degree || '授课型硕士',
    countries: arrayOf(initial.countries, regions),
    fields: arrayOf(initial.fields, subjects),
  }))
  const [currency, setCurrency] = useState(initial.budget_currency || 'HKD')
  const [english, setEnglish] = useState<boolean | null>(initial.english_medium ?? null)
  const [list, setList] = useState<Material[]>([])
  const [readings, setReadings] = useState<{ name: string; reading: Reading; file: File }[]>([])
  const [choices, setChoices] = useState<Decisions>({})
  const [edit, setEdit] = useState(true)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const main = useRef<HTMLDivElement>(null)
  const cache = useRef(new WeakMap<File, Promise<Reading>>())
  const preview = useCallback((item: Material) => {
    let promise = cache.current.get(item.file)
    if (!promise) {
      promise = readMaterial(item)
      cache.current.set(item.file, promise)
    }
    return promise
  }, [])
  const scan = useAutoFill(editing ? user : undefined, storedFiles, initial, readings, choices)
  const { proposals } = scan
  // Match the actual sources, not filenames. Always retain a person's typed values.
  const discard = (removed: Set<Source>, removeMinimum: boolean) => {
    setChoices((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(
          ([, o]) => !(o?.derived && removeMinimum) && (!o?.source || !removed.has(o.source)),
        ),
      ),
    )
  }
  const resetScan = (ignore: boolean) => {
    discard(
      new Set(scan.read.flatMap((row) => row.suggestions.map((item) => item.source))),
      !!scan.exam && scan.read.includes(scan.exam),
    )
    scan.reset(ignore)
    setMessage('')
  }
  const info = useMemo(() => resolve(initial, proposals, choices), [initial, proposals, choices])
  const selected = list.filter((m) => m.checked)
  const validSize = selected.reduce((n, m) => n + m.file.size, 0) <= maxBatchBytes
  const move = (next: number) => {
    setMessage('')
    setStep(next)
    requestAnimationFrame(() => {
      main.current?.scrollTo(0, 0)
      main.current?.querySelector('h1')?.focus({ preventScroll: true })
    })
  }
  const review = async (manual = false) => {
    const items = manual ? [] : selected
    if (!manual && !validSize) return
    const parsed: typeof readings = []
    let skipped = 0
    try {
      for (const [i, item] of items.entries()) {
        setBusy(t('正在本机读取 ') + (i + 1) + ' / ' + items.length)
        try {
          parsed.push({ name: item.file.name, file: item.file, reading: await preview(item) })
        } catch (e) {
          if (e instanceof IgnoredMaterial) skipped++
          else throw e
        }
      }
      const output = await dedupeSelected(parsed, (row) => row.file)
      const repeated = parsed.length - output.length
      // A changed selection must not carry over accepted values from unchecked files.
      if (readings.length !== output.length || readings.some((row, i) => row.file !== output[i]?.file)) {
        const removed = new Set(
          readings
            .filter((r) => !output.some((o) => o.file === r.file))
            .flatMap((r) => r.reading.suggestions.map((s) => s.source)),
        )
        const removeMinimum =
          !!scan.exam &&
          (scan.read.includes(scan.exam)
            ? output.some((o) => o.reading.suggestions.some((s) => s.key.startsWith('ielts')))
            : !output.some((o) => o.reading.suggestions === scan.exam?.suggestions))
        discard(removed, removeMinimum)
      }
      setReadings(output)
      setEdit(!output.some((row) => row.reading.suggestions.length > 0))
      move(2)
      if (skipped || repeated)
        setMessage(
          (skipped ? t('跳过 {n} 份可能包含凭据的文件。', { n: skipped }) : '') +
            (repeated ? t('已合并 {n} 份重复原件。', { n: repeated }) : ''),
        )
    } catch {
      setMessage(t('材料读取失败。请重新选择文件，或手动填写。'))
    } finally {
      setBusy('')
    }
  }
  const save = async () => {
    if (scan.loading) return
    if (info.remaining) {
      setMessage(t('请先确认 {n} 处不同记录，也可以选择手动填写。', { n: info.remaining }))
      main.current?.querySelector<HTMLElement>('.ob-conflicts')?.focus()
      return
    }
    const issue = validate(info.values)
    if (issue) {
      setMessage(issue.text)
      setEdit(true)
      requestAnimationFrame(() => document.getElementById('ob-' + issue.key)?.focus())
      return
    }
    const values: Record<string, any> = {
      ...goals,
      budget_currency: currency,
      english_medium: english,
      sources: info.sources,
    }
    for (const key of keys) {
      const value = info.values[key]?.trim()
      values[key] = !value ? null : ranges[key] ? Number(value) : value
    }
    setBusy(t('正在保存…'))
    setMessage('')
    try {
      await onSave(
        values,
        readings.map((row) => row.file),
      )
    } catch (e) {
      setMessage(e instanceof Error && e.message ? e.message : t('未能保存档案，请检查连接后重试。'))
    } finally {
      setBusy('')
    }
  }
  const welcome = initial.name?.trim().split(/\s+/)[0]
  const titles = [
    welcome ? t('欢迎你，') + welcome : t('欢迎使用 Shortlist'),
    t('导入你的申请资料'),
    editing ? t('编辑你的申请档案') : t('确认你的申请档案'),
  ]
  const recognized = readings.filter((row) => row.reading.suggestions.length).length
  const drafts = readings.filter((row) => destination(row.reading.type || '') === '文书工作台').length
  const offers = readings.filter((row) => row.reading.type === 'Offer').length
  const instructions = [
    t('先告诉我你的申请计划，之后随时可以修改。'),
    t('先按文件名分类。只有预览或点击识别时，才会在本机读取内容。'),
    readings.length
      ? t('已选 {files} 份材料，其中 {recognized} 份识别出档案信息。', {
          files: readings.length,
          recognized,
        }) + (info.remaining ? t('还有 {n} 处需要核对。', { n: info.remaining }) : t('请核对后保存。'))
      : editing
        ? t('核对已有信息，或使用材料库补充缺少的内容。')
        : t('先填写已知的资料，考试成绩和其他经历可以稍后补充。'),
  ]
  const go = () => {
    if (step === 0) move(1)
    else if (step === 1) void review()
    else void save()
  }
  return (
    <div className="ob-shell">
      <aside className="ob-illustration">
        <div className="ob-brand">
          <img alt="" src="/art/logo.svg" width={37} height={37} />
          Shortlist
        </div>
      </aside>
      <div className="ob-main" ref={main}>
        <div className="ob-container">
          <div className="ob-head">
            <ol className="ob-progress" aria-label={t('建档进度')}>
              {headings.map((name, i) => (
                <li
                  key={name}
                  aria-current={i === step ? 'step' : undefined}
                  className={i <= step ? 'ob-visited' : ''}
                >
                  <button type="button" disabled={!!busy || i >= step} onClick={() => move(i)}>
                    <span>{step > i ? <Check size={16} strokeWidth={3} /> : i + 1}</span>
                    {t(name)}
                  </button>
                </li>
              ))}
            </ol>
            <LanguagePicker compact />
            <button
              type="button"
              className="ob-close"
              title={editing ? t('取消编辑') : t('退出登录')}
              aria-label={editing ? t('取消编辑') : t('退出登录')}
              disabled={!!busy}
              onClick={onExit}
            >
              <X size={19} />
            </button>
          </div>
          <h1 tabIndex={-1}>{titles[step]}</h1>
          <p className="ob-intro">{instructions[step]}</p>
          {step === 2 && scan.examNote && (
            <p className="ob-hint" role="status">
              {scan.examNote}
            </p>
          )}
          {step === 2 && (drafts > 0 || offers > 0) && (
            <p className="ob-hint">
              {drafts > 0 &&
                t('文书工作台将显示 {n} 份本机文书，编辑并保存后才会同步正文。', { n: drafts })}
              {offers > 0 && t('Offer 中心将显示 {n} 份待核对通知书，不会改变申请状态。', { n: offers })}
              {t('相同原件只保留一份。')}
            </p>
          )}
          <fieldset disabled={!!busy} className="ob-stage">
            {step === 0 && <Goals info={goals} change={setGoals} />}
            {step === 1 && (
              <FilePicker
                list={list}
                setList={setList}
                preview={preview}
                onManual={() => void review(true)}
                message={setMessage}
                busy={setBusy}
              />
            )}
            {step === 2 && editing && <AutoFill scan={scan} reset={resetScan} add={() => move(1)} />}
            {step === 2 && (
              <Review
                info={info}
                goals={goals}
                choices={choices}
                choose={(key, o) => {
                  scan.editField(key)
                  setChoices((prev) => {
                    const next = { ...prev, [key]: o }
                    if (
                      (key === 'ielts' || key === 'ielts_date') &&
                      prev.ielts_min?.derived &&
                      scan.exam
                    )
                      delete next.ielts_min
                    return next
                  })
                  setMessage('')
                }}
                editing={edit}
                setEditing={setEdit}
                files={readings}
                back={() => move(0)}
                english={english}
                setEnglish={setEnglish}
                currency={currency}
                setCurrency={setCurrency}
              />
            )}
          </fieldset>
          <div className="ob-bottom">
            {message && (
              <div className="ob-alert" role="alert">
                {message}
              </div>
            )}
            <div className="ob-spread">
              {step === 0 ? (
                <button type="button" disabled={!!busy} onClick={() => void review(true)}>
                  {t('直接填写档案')}
                </button>
              ) : (
                <button type="button" disabled={!!busy} onClick={() => move(step - 1)}>
                  <ChevronLeft size={18} />
                  {t('上一步')}
                </button>
              )}
              <button
                type="button"
                className="ob-primary"
                disabled={!!busy || (step === 1 && !validSize) || (step === 2 && scan.loading)}
                onClick={go}
              >
                {busy ? (
                  <>
                    <LoaderCircle className="ob-rotate" size={18} />
                    <span role="status">{busy}</span>
                  </>
                ) : (
                  <>
                    {step === 0
                      ? t('下一步')
                      : step === 1
                        ? selected.length
                          ? t('识别 {n} 份文件', { n: selected.length })
                          : t('继续填写')
                        : editing
                          ? t('保存档案')
                          : t('确认并开始选校')}
                    <ChevronRight size={18} />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
