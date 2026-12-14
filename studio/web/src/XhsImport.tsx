'use client'
import { useEffect, useState } from 'react'
import { FileUp, LockKeyhole, RefreshCw } from 'lucide-react'
import { api, localDate, message, Program, school } from './client'
import { t } from './i18n'
import { schoolInfo } from './schools'
import { Action, Dialog } from './ui'
import { copy, Draft, fileLimit, fingerprint, labels, parseNotes, Stage, validMonth } from './XhsNotes'
import './xhs.css'

type Feed = { configured: boolean; notes: unknown[] }
type Result = { saved: number; duplicates: number }
type Props = {
  programs: Program[]
  existing: Pick<Draft, 'url' | 'slug' | 'kind'>[]
  year: number
  close: () => void
  saved: (result: Result) => void
}

export default function XhsImport({ programs, existing, year, close, saved }: Props) {
  const [input, setInput] = useState('')
  const [review, setReview] = useState<ReturnType<typeof parseNotes>>()
  const [error, fail] = useState('')
  const [feed, setFeed] = useState<Feed | null>()
  const [fileBusy, setFileBusy] = useState(false)
  useEffect(() => {
    let active = true
    api<Feed>('/community/xhs/source?intake=' + year)
      .then((result) => {
        if (active) setFeed(result)
      })
      .catch(() => {
        if (active) setFeed(null)
      })
    return () => {
      active = false
    }
  }, [year])

  function preview(raw: string) {
    fail('')
    try {
      const parsed = parseNotes(raw, programs, year)
      if (!parsed.drafts.length) {
        fail(
          parsed.otherIntake
            ? copy('没有匹配所选入学年的笔记。', 'No notes matched this intake.')
            : copy(
                '未找到有效笔记。每条需有一个小红书笔记链接或分享短链。',
                'No valid notes found. Include one Xiaohongshu note or share link per entry.',
              ),
        )
        return
      }
      setReview(parsed)
    } catch (e) {
      fail(message(e))
    }
  }

  const options = programs.map((p) => (
    <option key={p.slug} value={p.slug}>
      {schoolInfo(p.school)?.short || school(p)} · {p.name}
    </option>
  ))
  const seen = new Set(existing.filter((row) => row.url).map(fingerprint))
  const rows = (review?.drafts || []).map((row) => {
    const key = fingerprint(row)
    const complete = Boolean(row.slug && row.kind && validMonth(row.month))
    const duplicate = complete && seen.has(key)
    if (complete) seen.add(key)
    const program = programs.find((p) => p.slug === row.slug)
    return { row, duplicate, ready: complete && !duplicate, program }
  })
  const chosen = rows.filter((item) => item.ready && item.row.selected)
  const available = rows.filter((item) => item.ready).length
  const update = (index: number, changes: Partial<Draft>) => {
    if (!review) return
    setReview({
      ...review,
      drafts: review.drafts.map((r, i) => (index === i ? { ...r, selected: false, ...changes } : r)),
    })
    fail('')
  }
  const errorBox = error && (
    <p className="error" role="alert">
      {error}
    </p>
  )
  return (
    <Dialog title={copy('导入小红书线索', 'Import Xiaohongshu notes')} onClose={close}>
      <div className="xhs-import">
        <div className="xhs-private">
          <LockKeyhole size={16} />
          <span>
            {year} {t('入学')} ·{' '}
            {copy(
              '仅自己可见，不参与社区统计，也不会改变申请状态。',
              'Private. Excluded from community totals and application status.',
            )}
          </span>
        </div>
        {!review ? (
          <>
            <label>
              {copy('粘贴分享文字', 'Paste shared notes')}
              <textarea
                value={input}
                spellCheck={false}
                rows={6}
                disabled={fileBusy}
                onChange={(e) => {
                  setInput(e.target.value)
                  fail('')
                }}
                placeholder={copy(
                  '每条包含一个笔记链接，多条用空行分隔。可一并粘贴学校、项目、进度和月份。',
                  'One link per note. Separate notes with blank lines. Include the school, program, milestone and month if known.',
                )}
              />
            </label>
            <div className="row between wrap">
              <label className="xhs-file">
                <FileUp size={17} />
                {copy('打开 TXT 或 JSON', 'Open TXT or JSON')}
                <input
                  className="sr"
                  type="file"
                  accept=".txt,.json"
                  disabled={fileBusy}
                  onChange={async (e) => {
                    const file = e.currentTarget.files?.[0]
                    e.currentTarget.value = ''
                    if (!file) return
                    if (file.size > fileLimit || !/\.(txt|json)$/i.test(file.name)) {
                      fail(
                        copy(
                          '请选择不超过 256 KB 的 TXT 或 JSON 文件。',
                          'Choose a TXT or JSON file up to 256 KB.',
                        ),
                      )
                      return
                    }
                    setFileBusy(true)
                    try {
                      preview(await file.text())
                    } catch {
                      fail(copy('本机文件读取失败。', 'Could not read this file.'))
                    } finally {
                      setFileBusy(false)
                    }
                  }}
                />
              </label>
              <small>{copy('最多 50 条 · 256 KB', 'Up to 50 notes · 256 KB')}</small>
            </div>
            <small>
              {copy(
                '只在本机识别，不打开帖子。确认后仅保存去参数链接、项目、入学年、进度和月份。分享短链仍可能含分享标识。',
                'Text stays on this device. Posts are never opened. Only the cleaned link, program, intake, milestone and month are saved after review. Short links may still identify a share.',
              )}
            </small>
            {feed === null ? (
              <small>
                {copy(
                  '授权数据源暂不可用，仍可导入本机材料。',
                  'The authorized feed is unavailable. You can still import local files.',
                )}
              </small>
            ) : feed?.configured ? (
              feed.notes.length ? (
                <button
                  type="button"
                  className="secondary"
                  disabled={fileBusy}
                  onClick={() => preview(JSON.stringify(feed))}
                >
                  <RefreshCw />
                  {copy('核对授权数据源', 'Review authorized feed')} · {feed.notes.length}
                </button>
              ) : (
                <small>
                  {copy('授权数据源暂无该入学年的线索。', 'No authorized notes for this intake.')}
                </small>
              )
            ) : (
              feed && (
                <small>
                  {copy(
                    '当前未连接授权数据源，无法自动搜索小红书。',
                    'No authorized feed connected. Automatic Xiaohongshu search is unavailable.',
                  )}
                </small>
              )
            )}
            {errorBox}
            <button
              type="button"
              className="primary wide"
              disabled={fileBusy || !input.trim()}
              onClick={() => preview(input)}
            >
              {copy('识别并核对', 'Review notes')}
            </button>
          </>
        ) : (
          <>
            <div className="row between wrap">
              <strong>
                {copy('核对线索', 'Review')} · {rows.length}
              </strong>
              <button
                className="link"
                onClick={() => {
                  setReview(undefined)
                  fail('')
                }}
              >
                {copy('返回导入', 'Back to import')}
              </button>
            </div>
            {!!(review.invalid || review.otherIntake) && (
              <small role="status">
                {copy('已跳过无效条目', 'Skipped invalid entries')} {review.invalid} ·{' '}
                {copy('入学年不符', 'Other intake')} {review.otherIntake}
              </small>
            )}
            <small>
              {copy(
                '请逐条确认。识别不确定的字段会留空。找不到 QS 项目时，请先在选校页收藏。',
                'Review each item. Uncertain fields stay blank. Favorite missing QS programs in Explore first.',
              )}
            </small>
            <div className="xhs-list">
              {rows.map(({ row, ready, duplicate, program }, i) => (
                <fieldset className="xhs-note" key={i}>
                  <legend className="sr">
                    {copy('线索', 'Note')} {i + 1}
                  </legend>
                  <div className="row between wrap">
                    <label className="xhs-pick">
                      <input
                        type="checkbox"
                        checked={ready && row.selected}
                        disabled={!ready}
                        onChange={(e) => update(i, { selected: e.target.checked })}
                      />
                      {copy('选择', 'Select')} {i + 1}
                    </label>
                    <small>
                      {duplicate
                        ? copy('重复，已跳过', 'Duplicate, skipped')
                        : !ready
                          ? copy('待补全', 'Missing fields')
                          : row.selected
                            ? copy('已选', 'Selected')
                            : copy('待确认', 'Review')}
                    </small>
                  </div>
                  <small className="xhs-url">{row.url}</small>
                  {row.excerpt && (
                    <details className="xhs-excerpt">
                      <summary>{copy('查看本机文字摘录', 'View local excerpt')}</summary>
                      {row.excerpt}
                    </details>
                  )}
                  <label>
                    {copy('学校与项目', 'University and program')}
                    <select value={row.slug} onChange={(e) => update(i, { slug: e.target.value })}>
                      <option value="">{copy('请选择项目', 'Choose program')}</option>
                      {options}
                    </select>
                  </label>
                  {program && (
                    <small className="xhs-selected">
                      {school(program)} · {program.name}
                    </small>
                  )}
                  <div className="xhs-details">
                    <label>
                      {t('进度类型')}
                      <select
                        value={row.kind}
                        onChange={(e) => update(i, { kind: e.target.value as Stage })}
                      >
                        <option value="">{copy('请选择进度', 'Choose milestone')}</option>
                        {Object.entries(labels).map(([value, label]) => (
                          <option key={value} value={value}>
                            {t(label)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('发生月份')}
                      <input
                        type="month"
                        min="2024-01"
                        max={localDate().slice(0, 7)}
                        value={row.month}
                        onChange={(e) => update(i, { month: e.target.value })}
                      />
                    </label>
                  </div>
                </fieldset>
              ))}
            </div>
            {errorBox}
            <div className="row wrap between xhs-confirm">
              <label className="xhs-pick">
                <input
                  type="checkbox"
                  checked={!!available && chosen.length === available}
                  disabled={!available}
                  onChange={(e) =>
                    setReview({
                      ...review,
                      drafts: rows.map(({ row, ready }) => ({
                        ...row,
                        selected: ready && e.target.checked,
                      })),
                    })
                  }
                />
                {copy('全选可保存项', 'Select all eligible')} · {available}
              </label>
              <Action
                run={async () => {
                  const notes = chosen.map(({ row: { slug, kind, month, url } }) => ({
                    slug,
                    kind,
                    month,
                    url,
                    intake: year,
                  }))
                  saved(await api<Result>('/community/xhs/import', 'POST', { notes }))
                }}
                notify={fail}
                disabled={!chosen.length}
              >
                {copy('私存所选', 'Save privately')} · {chosen.length}
              </Action>
            </div>
          </>
        )}
      </div>
    </Dialog>
  )
}
