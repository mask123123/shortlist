'use client'
import { t, isEnglish } from '../i18n'

import { useEffect, useMemo, useState } from 'react'
import { FileSearch, FolderOpen, LoaderCircle, RefreshCw } from 'lucide-react'
import { current, localOriginals, type Account, type Material } from '../client'
import { inferType, isIgnoredPath, sensitivePath, type FilingType } from '../filing'
import { fieldTitles, type Field, type Suggestion } from './extraction'
import { material, maxBatchBytes, maxFileBytes, maxFileCount, readMaterial } from './materials'
import type { Decisions } from './Review'
import './autofill.css'

const priority = ['申请表格', '语言与考试', '成绩与证书', 'CV', '实习与科研']
type Candidate = { doc: Material; category: FilingType }
type Result = { file: string; suggestions: Suggestion[] }
type Scan = { user?: Account; read: Result[]; failed: number; checked: number; loading: boolean }
const empty: Scan = { read: [], failed: 0, checked: 0, loading: false }
const none: Material[] = []

function candidates(files: Material[]) {
  const latest = new Map<string, Material>()
  for (const doc of files) {
    const group = doc.group_id || String(doc.id)
    const prev = latest.get(group)
    if (!prev || prev.version < doc.version) latest.set(group, doc)
  }
  const eligible: Candidate[] = []
  for (const doc of latest.values()) {
    const name = doc.filename || doc.name
    if (
      !/\.(?:docx|pdf|txt|md|markdown|csv)$/i.test(name) ||
      !/^[a-f0-9]{64}$/.test(doc.sha256) ||
      doc.size <= 0 ||
      isIgnoredPath(name) ||
      sensitivePath(name) ||
      /面试|复习|笔记|样例|模板|范文|interview|sample|template/i.test(name)
    )
      continue
    const inferred = inferType(name)
    if (['Offer', 'RL', 'PS', 'SOP', 'Essay', 'RP'].includes(inferred)) continue
    const category = ['简历与文书', '其他材料'].includes(doc.type) ? inferred : doc.type
    if (priority.includes(category)) eligible.push({ doc, category: category as FilingType })
  }
  eligible.sort(
    (a, b) => priority.indexOf(a.category) - priority.indexOf(b.category) || b.doc.id - a.doc.id,
  )
  const selected: Candidate[] = []
  const seen = new Set<string>()
  let bytes = 0
  for (const item of eligible) {
    const doc = item.doc
    if (seen.has(doc.sha256)) continue
    seen.add(doc.sha256)
    if (doc.size > maxFileBytes || bytes + doc.size > maxBatchBytes || selected.length >= maxFileCount)
      continue
    bytes += doc.size
    selected.push(item)
  }
  return { selected, skipped: seen.size - selected.length }
}

function linked(key: Field) {
  if (key === 'gpa' || key === 'gpa_scale') return 'gpa'
  if (key.startsWith('graduation_')) return 'graduation'
  if (key === 'gre' || key === 'gre_writing') return 'gre'
}

const examKeys = (Object.keys(fieldTitles) as Field[]).filter((k) => k.startsWith('ielts'))

// One exam must come from one result. Even identical totals can belong to different sittings.
function examSource(rows: Result[], initial: Record<string, unknown>) {
  const saved = examKeys.filter((k) => String(initial[k] ?? '').trim())
  const sources = initial.sources as Record<string, { file?: string }> | undefined
  if (saved.length && !/^\d{4}-\d{2}-\d{2}$/.test(String(initial.ielts_date))) return
  const attempts = []
  for (const row of rows) {
    const fields = row.suggestions.filter((s) => examKeys.includes(s.key))
    if (!fields.some((s) => s.key !== 'ielts_date')) continue
    const values = new Map(fields.map((s) => [s.key, s.value]))
    if (fields.some((s) => s.value !== values.get(s.key))) continue
    const date = values.get('ielts_date') || ''
    if (
      saved.length &&
      (date !== initial.ielts_date ||
        saved.some(
          (k) =>
            sources?.[k]?.file !== row.file ||
            (k !== 'ielts_date' && Number(values.get(k)) !== Number(initial[k])),
        ))
    )
      continue
    attempts.push({ row, date, values })
  }
  attempts.sort((a, b) => b.date.localeCompare(a.date) || b.values.size - a.values.size)
  const [first, ...others] = attempts
  if (!first) return
  // Equally recent files can disagree, including two undated CVs. Do not guess.
  if (
    others.some(
      ({ date, values }) =>
        date === first.date &&
        [...values].some(([k, v]) => first.values.has(k) && first.values.get(k) !== v),
    )
  )
    return
  return first.row
}

function missingFields(
  rows: Result[],
  initial: Record<string, unknown>,
  explicit: Suggestion[],
  choices: Decisions,
  exam?: Result,
) {
  const manual = (key: Field) => choices[key] && !choices[key]?.source
  const stored = (key: Field) => String(initial[key] ?? '').trim()
  const proposed = new Set(explicit.map((x) => x.key))
  const output: Suggestion[] = []
  for (const row of rows) {
    const blocked = new Set<string>()
    for (const item of row.suggestions) {
      const group = linked(item.key)
      if (!group) continue
      const saved = manual(item.key) ? choices[item.key]?.value : stored(item.key)
      if (
        (saved && Number(saved) !== Number(item.value)) ||
        explicit.some((x) => x.key === item.key && x.value !== item.value)
      )
        blocked.add(group)
    }
    for (const item of row.suggestions) {
      const group = linked(item.key)
      if (
        stored(item.key) ||
        (item.key.startsWith('ielts') && row !== exam) ||
        proposed.has(item.key) ||
        manual(item.key) ||
        (group && blocked.has(group))
      )
        continue
      output.push(item)
    }
  }
  return output
}

export function useAutoFill(
  user: Account | undefined,
  files: Material[] = none,
  initial: Record<string, unknown>,
  readings: { name: string; reading: { suggestions: Suggestion[] } }[],
  choices: Decisions,
) {
  const [scan, update] = useState<Scan>(empty)
  const [generation, renew] = useState(0)
  const [ignored, setIgnored] = useState(false)
  const [editedExam, markEdited] = useState<Suggestion[]>()
  const { selected, skipped } = useMemo(() => candidates(user ? files : none), [user, files])
  useEffect(() => {
    if (!user || !selected.length || ignored) return
    let active = true
    const valid = () => active && current(user)
    async function run(owner: Account) {
      const next: Scan = { ...empty, user: owner, loading: true, read: [] }
      let cvs = 0
      for (const { doc, category } of selected) {
        if (!valid()) return
        // Each program may have a variant of the same CV. Prefer the newest two readable copies.
        if (category === 'CV' && cvs >= 2) continue
        try {
          const blob = (await localOriginals(owner, [doc])).get(doc.sha256)
          if (!valid()) return
          if (!blob || !blob.size || blob.size > maxFileBytes) throw Error()
          const file = new File([blob], doc.filename || doc.name, { type: blob.type })
          const result = await readMaterial(material(file, file.name), category)
          if (!valid()) return
          if (!result.text) next.failed++
          if (result.suggestions.length) {
            if (category === 'CV') cvs++
            next.read.push({ file: file.name, suggestions: result.suggestions })
          }
        } catch {
          if (!valid()) return
          next.failed++
        }
        next.checked++
        // Avoid shifting focused fields on every result. Apply a single batch at completion.
        update({ ...empty, user: owner, checked: next.checked, loading: true })
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
      }
      if (valid()) update({ ...next, loading: false })
    }
    // Avoid starting duplicate reads when React replays effects in development.
    const timer = setTimeout(() => {
      if (valid()) void run(user)
    }, 0)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [user, selected, ignored, generation])
  const data =
    !user || !current(user) || ignored || !selected.length
      ? empty
      : scan.user === user
        ? scan
        : { ...empty, loading: true }
  const english = isEnglish()
  const merged = useMemo(() => {
    const imports = readings.map(({ name, reading }) => ({
      file: name,
      suggestions: reading.suggestions,
    }))
    const importedExams = imports.filter((row) => row.suggestions.some((s) => examKeys.includes(s.key)))
    const candidate = examSource(importedExams.length ? importedExams : data.read, initial)
    // Editing a displayed band should keep the other bands from that same reading.
    // Typing before a scan completes or changing the date/total must suppress new suggestions.
    const exam =
      choices.ielts ||
      choices.ielts_date ||
      (candidate?.suggestions !== editedExam && examKeys.some((k) => choices[k]))
        ? undefined
        : candidate
    const explicit = imports.flatMap((row) =>
      row.suggestions.filter((s) => !examKeys.includes(s.key) || row === exam),
    )
    const suggestions = missingFields(data.read, initial, explicit, choices, exam)
    const examNote = !importedExams.length
      ? ''
      : !exam
        ? t('导入的雅思记录无法与当前成绩确认属于同一场考试，已跳过。可手动核对并填写。')
        : importedExams.length > 1
          ? t('雅思成绩只采用「{file}」中的一场记录。', { file: exam.file })
          : ''
    return { suggestions, proposals: [...explicit, ...suggestions], examNote, exam }
  }, [data.read, readings, initial, choices, editedExam, english])
  return {
    ...data,
    ...merged,
    editField(key: Field) {
      if (examKeys.includes(key) && merged.exam) markEdited(merged.exam.suggestions)
    },
    ignored,
    skipped,
    available: selected.length > 0,
    reset(ignore: boolean) {
      update(empty)
      setIgnored(ignore)
      renew((n) => n + 1)
    },
  }
}

export default function AutoFill({
  scan,
  reset,
  add,
}: {
  scan: ReturnType<typeof useAutoFill>
  reset: (ignored: boolean) => void
  add: () => void
}) {
  const keys = new Set(scan.suggestions.map((item) => item.key))
  const title = scan.ignored
    ? t('已忽略本次建议')
    : scan.loading
      ? t('正在本机识别材料 · 已检查 {n} 份', { n: scan.checked })
      : keys.size
        ? t('从材料库找到 {n} 项可补充信息', { n: keys.size })
        : scan.available
          ? t('已检查 {n} 份材料，未发现可补充的信息', { n: scan.checked })
          : t('从已有材料补充档案')
  return (
    <section className="ob-automatic" aria-label={t('材料库自动补全')}>
      <div className="ob-automatic-status" role="status">
        {scan.loading ? <LoaderCircle size={18} className="ob-rotate" /> : <FileSearch size={18} />}
        <strong>{title}</strong>
      </div>
      <p>
        {scan.ignored
          ? t('可继续手动填写，或重新识别材料库。')
          : scan.available
            ? t('只补充空白字段，保留已填内容。核对后点击「保存档案」生效。')
            : t('可选择包含背景表、简历或成绩单的文件夹，在本机识别。')}
      </p>
      {keys.size > 0 && (
        <details>
          <summary>{t('查看补充项与来源')}</summary>
          <ul>
            {Array.from(keys).map((key) => {
              const sources = new Set(
                scan.suggestions.filter((s) => s.key === key).map((s) => s.source.file),
              )
              return (
                <li key={key}>
                  <b>{t(fieldTitles[key])}</b>
                  <span>{[...sources].join(isEnglish() ? ', ' : '、')}</span>
                </li>
              )
            })}
          </ul>
        </details>
      )}
      {(scan.failed > 0 || scan.skipped > 0) && !scan.ignored && (
        <small>
          {scan.failed > 0 && t('{n} 份原件无法读取或未识别到文字。', { n: scan.failed })}
          {scan.skipped > 0 && t('{n} 份超出读取上限，可单独导入。', { n: scan.skipped })}
        </small>
      )}
      <div className="ob-automatic-controls">
        <button type="button" onClick={add}>
          <FolderOpen size={15} />
          {t('重新选择文件夹')}
        </button>
        {scan.available && !scan.loading && (
          <button type="button" onClick={() => reset(false)}>
            <RefreshCw size={14} />
            {t('重新识别材料库')}
          </button>
        )}
        {(scan.loading || keys.size > 0) && (
          <button type="button" onClick={() => reset(true)}>
            {scan.loading ? t('停止识别') : t('忽略本次建议')}
          </button>
        )}
      </div>
    </section>
  )
}
