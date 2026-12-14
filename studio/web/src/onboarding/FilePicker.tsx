import { t } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  Check,
  FileBadge,
  FileText,
  FolderOpen,
  FolderPlus,
  Files,
  Plus,
  LockKeyhole,
  Laptop,
  GitBranch,
  Eye,
  Trash2,
  ShieldCheck,
  X,
} from 'lucide-react'
import {
  acceptTypes,
  droppedFiles,
  groups,
  groupFor,
  readingNote,
  maxFileCount,
  maxBatchBytes,
  material,
  usable,
  fileSize,
  type Material,
  type Reading,
} from './materials'

interface Props {
  list: Material[]
  setList: (list: Material[]) => void
  preview: (item: Material) => Promise<Reading>
  onManual: () => void
  message: (error: string) => void
  busy: (text: string) => void
}
const icons = [FileText, FileBadge, Files, LockKeyhole, FolderOpen, FileText, FileBadge]

function FilePreview({
  item,
  read,
  close,
}: {
  item: Material
  read: Props['preview']
  close: () => void
}) {
  const [result, setResult] = useState<Reading>()
  const [src, setSrc] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const isImage = /\.(?:png|jpe?g|webp)$/i.test(item.file.name)
  useEffect(() => {
    const el = dialog.current
    el?.showModal()
    let canceled = false
    let url = ''
    if (isImage) {
      url = URL.createObjectURL(item.file)
      setSrc(url)
    } else
      void read(item)
        .then((r) => {
          if (!canceled) setResult(r)
        })
        .catch(() => {
          if (!canceled) setResult({ text: '', suggestions: [], note: '文件可能包含凭据，已跳过。' })
        })
    return () => {
      canceled = true
      if (url) URL.revokeObjectURL(url)
      el?.close()
    }
  }, [item, read, isImage])
  return (
    <dialog ref={dialog} aria-labelledby="preview-title" onCancel={close} className="ob-preview">
      <div className="ob-spread">
        <strong id="preview-title">{item.file.name}</strong>
        <button type="button" aria-label={t('关闭预览')} onClick={close}>
          <X size={20} />
        </button>
      </div>
      <p>
        {fileSize(item.file.size)} · {isImage ? t('本机图片预览') : t('本机文字预览，最多 3,500 字')}
      </p>
      {isImage ? (
        src && <img src={src} alt={item.file.name} />
      ) : result ? (
        <>
          {result.note && <p>{readingNote(result.note)}</p>}
          <pre>{result.text}</pre>
        </>
      ) : (
        <p>{t('正在读取…')}</p>
      )}
    </dialog>
  )
}
export default function FilePicker({ list, setList, preview, onManual, message, busy }: Props) {
  const files = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const [expanded, setExpanded] = useState<number[]>([])
  const [dragging, setDragging] = useState(false)
  const [show, setShow] = useState<Material>()
  const selected = list.filter((f) => f.checked)
  const total = selected.reduce((sum, f) => sum + f.file.size, 0)
  const add = (incoming: Material[], skipped = false) => {
    const next = list.slice()
    const groupsToOpen = new Set(expanded)
    for (const entry of incoming) {
      if (next.length >= maxFileCount) {
        skipped = true
        break
      }
      if (
        !usable(entry) ||
        next.some(
          (m) =>
            m.path === entry.path &&
            m.file.size === entry.file.size &&
            m.file.lastModified === entry.file.lastModified,
        )
      ) {
        skipped = true
        continue
      }
      if (!entry.checked) groupsToOpen.add(entry.group)
      next.push(entry)
    }
    setExpanded(Array.from(groupsToOpen))
    setList(next)
    message(
      skipped
        ? t(
            '已略过重复、隐藏、空白、脚本、凭据、备份或不支持的文件。最多添加 100 份，每份不超过 25 MB。',
          )
        : '',
    )
  }
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(e.currentTarget.files || [])
    if (chosen.length) add(chosen.map((f) => material(f)))
    e.currentTarget.value = ''
  }
  const inspectOthers = async () => {
    const next: Material[] = []
    let found = 0,
      skipped = 0
    try {
      for (const entry of list) {
        if (entry.group !== 4) {
          next.push(entry)
          continue
        }
        busy(t('正在本机识别 ') + entry.file.name)
        try {
          const result = await preview(entry)
          const group = result.type ? groupFor(result.type) : 4
          if (group !== 4) found++
          next.push({ ...entry, group, checked: group !== 3 && (group !== 4 || entry.checked) })
        } catch {
          skipped++
        }
      }
      setList(next)
      message(
        t('已识别 {n} 份材料，请确认勾选范围。', { n: found }) +
          (skipped ? t('另跳过 {n} 份可能含凭据的文件。', { n: skipped }) : ''),
      )
    } finally {
      busy('')
    }
  }
  const drop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    busy(t('正在整理文件…'))
    try {
      const incoming = await droppedFiles(e.dataTransfer)
      add(incoming.files, incoming.skipped)
    } catch {
      message(t('无法读取拖入的目录，请改用选择文件夹。'))
    } finally {
      busy('')
    }
  }
  return (
    <>
      <input
        hidden
        aria-label={t('选择申请材料')}
        ref={files}
        type="file"
        multiple
        accept={acceptTypes}
        onChange={pick}
      />
      <input
        hidden
        aria-label={t('选择申请材料文件夹')}
        ref={(el) => {
          folder.current = el
          el?.setAttribute('webkitdirectory', '')
        }}
        type="file"
        multiple
        onChange={pick}
      />
      <div
        className={'ob-drop' + (dragging ? ' ob-dragging' : '')}
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setDragging(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={drop}
      >
        <div className="ob-folder">
          <FolderOpen strokeWidth={1.45} size={48} aria-hidden />
        </div>
        <div>
          <strong>
            {dragging
              ? t('松开以添加材料')
              : list.length
                ? t('已添加 {n} 份文件', { n: list.length })
                : t('拖入文件或文件夹')}
          </strong>
          <small>
            {list.length
              ? t('已选 {n} 份 · ', { n: selected.length }) + fileSize(total)
              : t('PDF、DOCX、TXT、MD、CSV 或图片')}
          </small>
        </div>
        <div className="ob-buttons">
          <button type="button" className="ob-secondary" onClick={() => files.current?.click()}>
            <Plus size={17} />
            {t('添加文件')}
          </button>
          <button type="button" onClick={() => folder.current?.click()}>
            <FolderPlus size={16} />
            {t('选择文件夹')}
          </button>
        </div>
      </div>
      {total > maxBatchBytes && (
        <div role="alert" className="ob-alert">
          {t('已选材料超过 150 MB，请取消部分文件后再导入。')}
        </div>
      )}
      {groups.map(([title, hint], i) => {
        const entries = list.filter((m) => m.group === i)
        if (!entries.length && i >= 4) return null
        const active = entries.filter((m) => m.checked).length
        const Icon = icons[i]
        return (
          <div className="ob-group" key={title}>
            <div className="ob-group-header">
              <input
                type="checkbox"
                aria-label={t('选择{item}', { item: t(title) })}
                ref={(el) => {
                  if (el) el.indeterminate = active > 0 && active < entries.length
                }}
                checked={!!active && active === entries.length}
                disabled={!entries.length}
                onChange={(e) =>
                  setList(list.map((m) => (m.group === i ? { ...m, checked: e.target.checked } : m)))
                }
              />
              <button
                type="button"
                disabled={!entries.length}
                aria-expanded={expanded.includes(i)}
                onClick={() =>
                  setExpanded(expanded.includes(i) ? expanded.filter((k) => k !== i) : [...expanded, i])
                }
              >
                <Icon size={22} aria-hidden />
                <b>{t(title)}</b>
                <span>
                  {entries.length
                    ? t('{count} / {total} 份', { count: active, total: entries.length })
                    : t('未添加')}
                </span>
                <small>{t(hint)}</small>
                {i === 3 && <em>{t('默认不选')}</em>}
                <ChevronDown size={16} />
              </button>
            </div>
            {expanded.includes(i) &&
              entries.map((m) => (
                <div className="ob-file" key={m.path + m.file.size + m.file.lastModified}>
                  <label>
                    <input
                      type="checkbox"
                      checked={m.checked}
                      onChange={(e) =>
                        setList(
                          list.map((row) => (row === m ? { ...row, checked: e.target.checked } : row)),
                        )
                      }
                    />
                    <span title={m.path}>{m.path}</span>
                  </label>
                  <small>{fileSize(m.file.size)}</small>
                  {(m.group !== 3 || /\.(png|jpe?g|webp)$/i.test(m.file.name)) && (
                    <button
                      type="button"
                      aria-label={t('在本机预览 ') + m.file.name}
                      title={t('仅在本机预览')}
                      onClick={() => setShow(m)}
                    >
                      <Eye size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    title={t('移除')}
                    aria-label={t('移除 ') + m.file.name}
                    onClick={() => setList(list.filter((row) => row !== m))}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
          </div>
        )
      })}
      {list.some((m) => m.group === 4) && (
        <button type="button" className="ob-secondary" onClick={() => void inspectOthers()}>
          {t('在本机识别未分类文件')}
        </button>
      )}
      <h2>{t('材料保存位置')}</h2>
      <div className="ob-storage">
        <div>
          <Check size={17} />
          <Laptop size={23} /> {t('本机材料库')}
        </div>
        <div>
          <GitBranch size={21} /> {t('GitHub 私有仓库')} <small>{t('未连接')}</small>
        </div>
      </div>
      <p className="ob-fine">
        <ShieldCheck size={16} />
        {t(
          '原件保存在本机，清除站点数据前请备份。按文件名和目录预分类，确认后账号会保存文件名、分类与摘要指纹。',
        )}
      </p>
      <div className="ob-helper">
        <FileText size={19} />
        {t('暂时没有材料？')}
        <button type="button" onClick={onManual}>
          {t('手动填写')}
        </button>
      </div>
      {show && <FilePreview item={show} close={() => setShow(undefined)} read={preview} />}
    </>
  )
}
