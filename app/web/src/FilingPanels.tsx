'use client'
import { t as tr } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { pdfTask } from './localText'
import {
  ArrowRight,
  Check,
  Download,
  Eye,
  FileCheck2,
  FolderPlus,
  LoaderCircle,
  ScanText,
  X,
} from 'lucide-react'
import {
  api,
  current,
  download,
  localOriginals,
  message,
  requireCurrent,
  saveFile,
  school,
  type Account,
  type Material,
} from './client'
import { Dialog, type Shared } from './ui'
import {
  dedupeSelected,
  destination,
  filePath,
  inferType,
  inspectFile,
  isIgnoredPath,
  labels,
  selectType,
  typeLabel,
  uniqueMaterials,
  writingType,
  type FilingType,
} from './filing'
import { material, usable, maxBatchBytes, maxFileCount } from './onboarding/materials'
import './filing.css'

export async function localFile(user: Account, doc: Material) {
  requireCurrent(user)
  const blob = (await localOriginals(user, [doc])).get(doc.sha256)
  requireCurrent(user)
  if (!blob) throw new Error(tr('这份原件不在当前设备。请在材料库重新导入同一份文件，或从备份恢复。'))
  return new File([blob], doc.filename, { type: blob.type })
}

export function Classification({
  value,
  change,
  label,
  disabled = false,
}: {
  value: string
  change: (v: FilingType) => void
  label: string
  disabled?: boolean
}) {
  return (
    <select
      aria-label={label}
      disabled={disabled}
      value={value}
      onChange={(e) => change(e.target.value as FilingType)}
    >
      {!Object.hasOwn(labels, value) && <option value={value}>{value}</option>}
      {Object.entries(labels).map(([type, name]) => (
        <option key={type} value={type}>
          {tr(name)}
        </option>
      ))}
    </select>
  )
}

export function DocumentOptions({
  ctx,
  doc,
  updated,
}: {
  ctx: Shared
  doc: Material
  updated: (group: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [preview, show] = useState(false)
  async function change(type: FilingType) {
    setBusy(true)
    try {
      requireCurrent(ctx.data.user)
      await api('/documents/' + doc.id, 'PATCH', { type })
      requireCurrent(ctx.data.user)
      updated(doc.group_id)
      await ctx.refresh()
      ctx.notify(tr('材料分类已更新'))
    } catch (e) {
      if (current(ctx.data.user)) ctx.notify(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="filing-options">
      <label>
        {tr('材料分类（同组所有版本）')}{' '}
        <Classification value={doc.type} change={change} label={tr('修改材料分类')} disabled={busy} />
      </label>
      <div className="row wrap">
        <button className="link" onClick={() => show(true)}>
          <Eye size={16} />
          {tr('本机预览')}{' '}
        </button>
        {writingType(doc.type) && (
          <button className="link" onClick={() => ctx.go('writer', 'doc-' + doc.id)}>
            {tr('去文书工作台')} <ArrowRight size={15} />
          </button>
        )}
        {doc.type === 'Offer' && (
          <button className="link" onClick={() => ctx.go('offers', 'doc-' + doc.id)}>
            {tr('去 Offer 中心')} <ArrowRight size={15} />
          </button>
        )}
      </div>
      {preview && <LocalPreview user={ctx.data.user} doc={doc} close={() => show(false)} />}
    </div>
  )
}

type Row = { type: FilingType; selected: boolean } & (
  { file: File; previous?: undefined } | { file?: undefined; previous: Material; missing: boolean }
)
export function FilingActions({
  ctx,
  disabled,
  updated,
}: {
  ctx: Shared
  disabled: boolean
  updated: (group: string) => void
}) {
  const { files, user } = ctx.data
  const [mode, show] = useState<'folder' | 'review'>()
  const [rows, setRows] = useState<Row[]>([])
  const [working, progress] = useState('')
  const [error, report] = useState('')
  const [notice, hint] = useState('')
  const [selectedCount, total] = rows.reduce(
    ([count, size], row) => (row.selected ? [count + 1, size + (row.file?.size || 0)] : [count, size]),
    [0, 0],
  )
  const close = () => {
    if (!working) {
      show(undefined)
      setRows([])
      report('')
      hint('')
    }
  }
  async function scan(incoming?: File[]) {
    if (disabled || working) return
    const previous = incoming
      ? []
      : files.filter(
          (d, i, all) =>
            all.findIndex((x) => x.group_id === d.group_id) === i &&
            d.type !== '证件与财务' &&
            !isIgnoredPath(d.filename),
        )
    report('')
    hint('')
    show(incoming ? 'folder' : 'review')
    setRows([])
    progress(tr('正在本机读取…'))
    const changes: Row[] = []
    let skipped = 0,
      missing = 0,
      bytes = 0
    try {
      const source = incoming || previous
      for (const [i, entry] of source.entries()) {
        requireCurrent(user)
        progress(tr('正在本机归类') + ' ' + (i + 1) + ' / ' + source.length)
        try {
          if (entry instanceof File) {
            if (
              !usable(material(entry)) ||
              changes.length >= maxFileCount ||
              bytes + entry.size > maxBatchBytes
            ) {
              skipped++
              continue
            }
            bytes += entry.size
            const { type } = await inspectFile(entry)
            changes.push({ file: entry, type, selected: type !== '证件与财务' && type !== '其他材料' })
          } else {
            // Read one at a time. Old imports may only have metadata on the current device.
            const blob = (await localOriginals(user, [entry])).get(entry.sha256)
            requireCurrent(user)
            if (!blob) missing++
            const local =
              blob instanceof File && blob.name === entry.filename
                ? blob
                : blob
                  ? new File([blob], entry.filename, { type: blob.type })
                  : null
            const type = local ? (await inspectFile(local)).type : inferType(entry.filename)
            if (type === entry.type || type === '其他材料') continue
            changes.push({
              previous: entry,
              type,
              missing: !blob,
              selected:
                !!blob && type !== '证件与财务' && [tr('其他材料'), '简历与文书'].includes(entry.type),
            })
          }
        } catch {
          skipped++
        }
      }
      requireCurrent(user)
      const distinct = await dedupeSelected(changes, (row) => (row.selected ? row.file : undefined))
      requireCurrent(user)
      const repeated = changes.length - distinct.length
      setRows(distinct)
      hint(
        [
          repeated ? tr('已合并') + ' ' + repeated + ' ' + tr('份重复原件。') : '',
          skipped ? tr('跳过') + ' ' + skipped + ' ' + tr('份不支持、超限或可能含凭据的文件。') : '',
          missing ? missing + ' ' + tr('份原件不在本设备。') : '',
        ]
          .filter(Boolean)
          .join(' '),
      )
    } catch (e) {
      report(message(e))
    } finally {
      progress('')
    }
  }
  async function commit() {
    if (working || !selectedCount) return
    const docs = files.slice()
    let count = 0,
      group = ''
    report('')
    try {
      for (const row of rows.filter((r) => r.selected)) {
        requireCurrent(user)
        progress(tr('正在保存') + ' ' + (row.previous ? row.previous.filename : row.file.name))
        if (row.previous) {
          if (row.previous.type === row.type) continue
          await api('/documents/' + row.previous.id, 'PATCH', { type: row.type })
          group = row.previous.group_id
        } else {
          selectType(row.file, row.type)
          const saved = await saveFile(user, row.file, docs)
          if (!saved) continue
          docs.push(saved)
          group = saved.group_id
        }
        count++
      }
      requireCurrent(user)
      updated(group)
      await ctx.refresh()
      ctx.notify(
        mode === 'folder'
          ? tr('已导入') + ' ' + count + ' ' + tr('份新材料，重复内容已合并。')
          : tr('已更新') + ' ' + count + ' ' + tr('份材料分类。'),
      )
      show(undefined)
      setRows([])
    } catch (e) {
      if (current(user)) {
        report(
          message(e) + (count ? ' ' + tr('已完成') + ' ' + count + ' ' + tr('份，请核对后重试。') : ''),
        )
        if (count) await ctx.refresh().catch(() => {})
      }
    } finally {
      progress('')
    }
  }
  return (
    <>
      <label className="secondary">
        <FolderPlus size={16} />
        {tr('导入文件夹')}{' '}
        <input
          className="sr"
          type="file"
          multiple
          disabled={disabled || !!working}
          ref={(el) => el?.setAttribute('webkitdirectory', '')}
          onChange={(e) => {
            const chosen = Array.from(e.target.files || [])
            if (chosen.length) void scan(chosen)
            e.target.value = ''
          }}
        />
      </label>
      {files.length > 0 && (
        <button className="secondary" disabled={disabled || !!working} onClick={() => void scan()}>
          <ScanText size={16} />
          {tr('重新识别分类')}{' '}
        </button>
      )}
      {mode && (
        <Dialog title={mode === 'folder' ? tr('核对文件夹材料') : tr('核对建议分类')} onClose={close}>
          <div className="filing-review">
            <p>
              {tr(
                '原件和目录路径留在本机，账号保存文件名、分类、版本与摘要指纹。文书正文仅在文书工作台保存时同步，通知书需自行核对。',
              )}{' '}
            </p>
            {mode === 'folder' ? (
              <small>
                {tr('每批最多 100 份、150 MB，每份最多 25 MB。默认不选证件、财务和未分类材料。')}
              </small>
            ) : (
              <small>
                {tr(
                  '按本机最新版本识别，更新会同步到同组全部版本。已有具体分类的材料需要手动勾选。',
                )}{' '}
              </small>
            )}
            {notice && <p>{notice}</p>}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {working && (
              <p role="status">
                <LoaderCircle size={16} />
                {working}
              </p>
            )}
            {!working && !rows.length && !error && (
              <p>{mode === 'folder' ? tr('没有可导入的材料。') : tr('没有新的分类建议。')}</p>
            )}
            {rows.length > 0 && (
              <div className="filing-choices">
                {rows.map((row, index) => {
                  const name = row.previous ? row.previous.filename : row.file.name
                  const patch = (values: { type?: FilingType; selected: boolean }) =>
                    setRows((items) =>
                      items.map((item, i) => (i === index ? { ...item, ...values } : item)),
                    )
                  return (
                    <div key={index}>
                      <label>
                        <input
                          type="checkbox"
                          disabled={!!working}
                          checked={row.selected}
                          onChange={(e) => patch({ selected: e.target.checked })}
                        />
                        <span>
                          {row.previous ? name : filePath(row.file)}
                          <small>
                            {row.previous && row.missing ? tr('仅按文件名 ·') + ' ' : ''}
                            {row.previous
                              ? tr('原分类为') + ' ' + typeLabel(row.previous.type) + ' · '
                              : ''}
                            {destination(row.type)}
                          </small>
                        </span>
                      </label>
                      <Classification
                        value={row.type}
                        label={tr('分类') + ' ' + name}
                        change={(type) => patch({ type, selected: true })}
                        disabled={!!working}
                      />
                    </div>
                  )
                })}
              </div>
            )}
            <div className="row wrap">
              <button className="secondary" onClick={close} disabled={!!working}>
                {tr('取消')}{' '}
              </button>
              <button
                className="primary"
                onClick={() => void commit()}
                disabled={!!working || !selectedCount || (mode === 'folder' && total > maxBatchBytes)}
              >
                {mode === 'folder' ? tr('确认导入') : tr('更新分类')} {selectedCount} {tr('份')}{' '}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  )
}

function PdfPages({ file }: { file: File }) {
  const [page, go] = useState(1)
  const [count, total] = useState(0)
  const [error, report] = useState('')
  const [busy, wait] = useState(true)
  const output = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true
    let task: Awaited<ReturnType<typeof pdfTask>> | undefined
    const render = async () => {
      wait(true)
      report('')
      const request = await pdfTask(file)
      if (!live) {
        await request.destroy()
        return
      }
      task = request
      const doc = await request.promise
      if (!live) return
      total(doc.numPages)
      const sheet = await doc.getPage(page)
      if (!live) return
      const { width, height } = sheet.getViewport({ scale: 1 })
      const viewport = sheet.getViewport({ scale: Math.min(1280 / width, 1800 / height, 3) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      canvas.setAttribute('aria-label', tr('PDF 第') + ' ' + page + ' ' + tr('页'))
      await sheet.render({ canvas, viewport }).promise
      if (live) output.current?.replaceChildren(canvas)
      sheet.cleanup()
    }
    void render()
      .catch(() => {
        if (live) report(tr('无法显示此页。请下载原件后核对。'))
      })
      .finally(() => {
        if (live) wait(false)
      })
    return () => {
      live = false
      void task?.destroy().catch(() => {})
    }
  }, [file, page])
  return (
    <>
      {count > 1 && (
        <div className="row between">
          <button className="link" disabled={busy || page === 1} onClick={() => go(page - 1)}>
            {tr('上一页')}{' '}
          </button>
          <small>
            {page} / {count}
          </small>
          <button className="link" disabled={busy || page === count} onClick={() => go(page + 1)}>
            {tr('下一页')}{' '}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">{tr('正在本机显示原页…')}</p>}
      <div className="filing-pdf" ref={output} hidden={busy || !!error} />
    </>
  )
}

function LocalPreview({ user, doc, close }: { user: Account; doc: Material; close: () => void }) {
  const [content, set] = useState('')
  const [pdf, attach] = useState<File>()
  const [original, toggle] = useState(false)
  const [src, img] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(true)
  useEffect(() => {
    let live = true,
      url = ''
    void localFile(user, doc)
      .then(async (f) => {
        if (!live) return
        if (/\.(?:jpe?g|png|webp)$/i.test(f.name)) {
          url = URL.createObjectURL(f)
          img(url)
        } else {
          const { text, note } = await inspectFile(f)
          if (live && current(user)) {
            set(text)
            fail(note || '')
            if (/\.pdf$/i.test(f.name)) {
              attach(f)
              toggle(!text)
            }
          }
        }
      })
      .catch((e) => {
        if (live) fail(message(e))
      })
      .finally(() => {
        if (live) wait(false)
      })
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [user, doc])
  return (
    <Dialog title={tr('本机预览')} onClose={close}>
      <div className="filing-preview">
        <strong>{doc.filename}</strong>
        <p>{tr('仅在当前设备显示。请以原件为准。')}</p>
        {busy && <p role="status">{tr('正在读取…')}</p>}
        {error && !original && <p role="status">{error}</p>}
        {pdf && content && (
          <button className="link" onClick={() => toggle(!original)}>
            {original ? tr('查看提取文字') : tr('查看 PDF 原页')}
          </button>
        )}
        {original && pdf && <PdfPages file={pdf} />}
        {src && <img src={src} alt={doc.filename} />}
        {content && !original && <pre>{content}</pre>}
        <div className="row wrap">
          <button className="secondary" onClick={close}>
            <X size={16} />
            {tr('关闭')}{' '}
          </button>
          <button
            className="primary"
            onClick={() => void download(user, doc).catch((e) => fail(message(e)))}
          >
            <Download size={16} />
            {tr('下载原件')}{' '}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

export function OfferLetters({ ctx, letters }: { ctx: Shared; letters: Material[] }) {
  const [preview, show] = useState<Material>()
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const [choices, choose] = useState<Record<number, string>>({})
  const { user, applications, programs } = ctx.data
  const label = (id: number) => {
    const app = applications.find((a) => a.id === id)
    const p = programs.find((p) => p.slug === app?.slug)
    return p ? school(p) + ' · ' + p.name : app?.slug || tr('申请')
  }
  async function associate(doc: Material, id: number) {
    if (!id || busy) return
    const previous = applications
      .find((a) => a.id === id)
      ?.documents.find((d) => d.group_id === doc.group_id && d.id !== doc.id)
    if (previous && !confirm(tr('这份申请已关联同组的其他版本，确定切换到当前文件吗？'))) return
    wait(true)
    report('')
    try {
      requireCurrent(user)
      await api('/applications/' + id + '/documents/' + doc.id, 'PUT')
      requireCurrent(user)
      await ctx.refresh()
      choose((prev) => ({ ...prev, [doc.id]: '' }))
      ctx.notify(tr('通知书已关联，申请状态未变'))
    } catch (e) {
      report(message(e))
    } finally {
      wait(false)
    }
  }
  const sorted = uniqueMaterials(letters).sort(
    (a, b) => Number('doc-' + b.id === ctx.selected) - Number('doc-' + a.id === ctx.selected),
  )
  return (
    <section className="filing-offers">
      <h2>
        {tr('待核对通知书')} <small>{sorted.length}</small>
      </h2>
      <p>{tr('根据材料分类显示。关联文件只用于整理，不会新增录取记录或改变申请状态。')}</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {sorted.map((doc) => {
        const linked = applications.filter((a) => a.documents.some((d) => d.id === doc.id))
        const available = applications.filter((a) => !linked.includes(a))
        return (
          <article key={doc.id}>
            <div className="row">
              <FileCheck2 size={21} />
              <strong className="grow">{doc.filename}</strong>
              <button className="link" onClick={() => show(doc)}>
                <Eye size={16} />
                {tr('本机预览')}{' '}
              </button>
            </div>
            {linked.map((a) => (
              <button key={a.id} className="link" onClick={() => ctx.go('apps', a.slug)}>
                <Check size={15} />
                {tr('已关联')} {label(a.id)}
              </button>
            ))}
            {available.length > 0 ? (
              <div className="row wrap">
                <select
                  aria-label={tr('关联申请') + ' ' + doc.filename}
                  disabled={busy}
                  value={choices[doc.id] || ''}
                  onChange={(e) => choose({ ...choices, [doc.id]: e.target.value })}
                >
                  <option value="">{tr('选择已有申请')}</option>
                  {available.map((a) => (
                    <option key={a.id} value={a.id}>
                      {label(a.id)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!choices[doc.id] || busy}
                  className="secondary"
                  onClick={() => void associate(doc, Number(choices[doc.id]))}
                >
                  {tr('关联这份通知书')}{' '}
                </button>
              </div>
            ) : (
              !linked.length && (
                <button className="link" onClick={() => ctx.go('explore')}>
                  {tr('去选校并添加申请')} <ArrowRight size={15} />
                </button>
              )
            )}
          </article>
        )
      })}
      {preview && <LocalPreview user={user} doc={preview} close={() => show(undefined)} />}
    </section>
  )
}
