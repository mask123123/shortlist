'use client'
import { t as tr, locale, isEnglish } from './i18n'
import { StatementStarter } from './Preparation'
import { CoachButton } from './Coaching'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import {
  ArrowLeft,
  BookMarked,
  Bold,
  Check,
  ChevronRight,
  CopyPlus,
  Download,
  FilePenLine,
  FileUp,
  Heading2,
  History,
  Italic,
  Link2,
  List,
  Plus,
  Quote,
  Save,
  Search,
  Trash2,
} from 'lucide-react'
import { api, current, message, requireCurrent, school, type Material } from './client'
import {
  contentHash,
  inspectFile,
  isIgnoredPath,
  typeLabel,
  uniqueMaterials,
  writingType,
} from './filing'
import { localFile } from './FilingPanels'
import { Banner, Dialog, Empty, Pane, type Shared } from './ui'
import './editor.css'

type Draft = {
  id?: number
  title: string
  content: string
  application_id: number | null
  version?: number
  type?: string
  category?: string
  updated_at?: string
  source_document_id?: number | null
}
type Revision = { version: number; title: string; content: string; type: string; created_at: string }
const writingTypes: Record<string, string> = {
  PS: '个人陈述 PS',
  SOP: '目的陈述 SOP',
  CV: '简历 CV',
  RL: '推荐信 RL',
  Essay: '短文 Essay',
  RP: '研究计划 RP',
  Other: '其他文书',
}
const memoryTypes: Record<string, string> = {
  general: '通用笔记',
  preference: '申请偏好',
  project: '项目素材',
  experience: '个人经历',
  requirement: '院校要求',
  writing: '写作偏好',
  interview: '面试笔记',
}
const limit = 150000
const displayDate = (raw?: string) =>
  raw
    ? new Date(raw).toLocaleString(locale(), {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : tr('未保存')
function count(content: string) {
  const latin = content.match(/[a-zA-Z0-9]+(?:['’-][a-zA-Z0-9]+)*/g)?.length || 0
  const cjk = content.match(/\p{Script=Han}/gu)?.length || 0
  return (
    (cjk ? cjk + ' ' + tr('个汉字 ·') + ' ' : '') +
    latin +
    ' ' +
    tr('个英文词 ·') +
    ' ' +
    Array.from(content).length +
    ' ' +
    tr('字符')
  )
}
function proposedTitle(name: string) {
  return (
    name
      .replace(/\.(?:md|txt|docx|pdf|markdown|csv)$/i, '')
      .trim()
      .slice(0, 500) || tr('导入的文稿')
  )
}
function download(draft: Draft, extension: 'md' | 'docx', blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download =
    (draft.title.trim() || tr('未命名')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100) +
    '.' +
    extension
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

async function readDocx(file: File) {
  const { unzipSync, strFromU8 } = await import('fflate')
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => f.name === 'word/document.xml' && f.originalSize < 16 * 1024 * 1024,
  })
  const bytes = zip['word/document.xml']
  if (!bytes) throw new Error(tr('找不到正文。请导出为未加密的 DOCX 文档，或直接粘贴文字。'))
  const doc = new DOMParser().parseFromString(strFromU8(bytes), 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error(tr('无法解析文档，请尝试另存一份 DOCX。'))
  const blocks = Array.from(doc.getElementsByTagNameNS('*', 'p'))
  const lines = blocks.map((p) => {
    const level = p
      .getElementsByTagNameNS('*', 'pStyle')[0]
      ?.getAttribute('w:val')
      ?.match(/^Heading([1-6])$/i)?.[1]
    const prefix = level
      ? '#'.repeat(+level) + ' '
      : p.getElementsByTagNameNS('*', 'numPr').length
        ? '- '
        : ''
    const text = Array.from(p.getElementsByTagNameNS('*', 'r'))
      .map((run) => {
        const words = Array.from(run.children)
          .map((item) =>
            item.localName === 't'
              ? item.textContent
              : item.localName === 'br'
                ? '\n'
                : item.localName === 'tab'
                  ? '\t'
                  : '',
          )
          .join('')
        if (!words.trim()) return words
        const style = (key: string) => {
          const element = run.getElementsByTagNameNS('*', key)[0]
          return element && !['0', 'false', 'off'].includes(element.getAttribute('w:val') || '')
        }
        const mark = (style('b') ? '**' : '') + (style('i') ? '*' : '')
        return mark ? words.replace(words.trim(), () => mark + words.trim() + mark) : words
      })
      .join('')
    return text.trim() ? prefix + text.trim() : ''
  })
  return lines.filter(Boolean).join('\n\n')
}

async function exportDocx(draft: Draft) {
  const { Document, Paragraph, TextRun, Packer, HeadingLevel } = await import('docx')
  const levels = [
    HeadingLevel.HEADING_1,
    HeadingLevel.HEADING_2,
    HeadingLevel.HEADING_3,
    HeadingLevel.HEADING_4,
    HeadingLevel.HEADING_5,
    HeadingLevel.HEADING_6,
  ]
  const rows = draft.content.replace(/\r\n?/g, '\n').split('\n')
  const children = rows.map((raw) => {
    const h = raw.match(/^(#{1,6})\s+/)
    const list = /^\s*[-*+]\s+/.test(raw)
    const quote = /^>\s+/.test(raw)
    const text = raw
      .replace(/^(?:#{1,6}|\s*[-*+]|>)\s+/, '')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    const runs = text.split(/(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g).map((s, i) => {
      const strong = i % 2 === 1 && s.startsWith('**')
      const italic = i % 2 === 1 && (s.startsWith('***') || (!strong && s.startsWith('*')))
      const trim = strong && italic ? 3 : strong ? 2 : i % 2 === 1 ? 1 : 0
      return new TextRun({
        text: trim ? s.slice(trim, -trim) : s,
        bold: strong || !!h,
        italics: italic || quote,
      })
    })
    return new Paragraph({
      heading: h ? levels[h[1].length - 1] : undefined,
      bullet: list ? { level: 0 } : undefined,
      indent: quote ? { left: 360 } : undefined,
      children: runs,
      spacing: { after: 60, line: 300 },
    })
  })
  const doc = new Document({
    title: draft.title,
    creator: 'Shortlist',
    styles: { default: { document: { run: { font: 'Times New Roman', size: 24 } } } },
    sections: [{ children }],
  })
  download(draft, 'docx', await Packer.toBlob(doc))
}

function Preview({ content }: { content: string }) {
  return (
    <article className="editor-preview">
      {content ? (
        <Markdown
          skipHtml
          components={{
            img: ({ alt }) => (
              <span>
                {tr('[图片')}
                {alt ? ' · ' + alt : ''}]
              </span>
            ),
            a: ({ children, href }) =>
              href && /^https?:\/\//i.test(href) ? (
                <a target="_blank" rel="noopener noreferrer" href={href}>
                  {children}
                </a>
              ) : (
                <span>{children}</span>
              ),
          }}
        >
          {content}
        </Markdown>
      ) : (
        <p>{tr('正文为空。')}</p>
      )}
    </article>
  )
}

const menu = [
  ['二级标题', Heading2, '## ', '', '标题'],
  ['加粗', Bold, '**', '**', '重点'],
  ['斜体', Italic, '*', '*', '文字'],
  ['列表', List, '- ', '', '项目'],
  ['引用', Quote, '> ', '', '引用'],
  ['链接', Link2, '[', '](https://)', '链接文字'],
] as const
function Library({ data, notify, selected, go, writer }: Shared & { writer: boolean }) {
  const path = writer ? '/essays' : '/memories'
  const noun = writer ? tr('文书') : tr('记忆')
  const types = writer ? writingTypes : memoryTypes
  const classes = writer ? 'type' : 'category'
  const [items, setItems] = useState<Draft[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [project, setProject] = useState(() =>
    String(data.applications.find((a) => a.slug === selected)?.id ?? 'all'),
  )
  const [category, setCategory] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [preview, setPreview] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [pending, setPending] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [view, setView] = useState<'versions' | 'sources'>('versions')
  const [open, setOpen] = useState(false)
  const [history, setHistory] = useState<Revision[]>([])
  const [historyError, setHistoryError] = useState('')
  const [old, setOld] = useState<Revision | null>(null)
  const [memories, setMemories] = useState<Draft[]>([])
  const [sourceError, setSourceError] = useState('')
  const [savingError, setSavingError] = useState('')
  const [reload, setReload] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const paper = useRef<HTMLElement>(null)
  const projectNames = useMemo(
    () =>
      new Map(
        data.applications.map((a) => {
          const p = data.programs.find((p) => p.slug === a.slug)
          return [a.id, p ? school(p) + ' · ' + p.name : a.slug]
        }),
      ),
    [data],
  )
  const filter = (d: Draft) =>
    (project === 'all' ||
      (project === 'none' ? !d.application_id : d.application_id === Number(project))) &&
    (!category || d[classes] === category) &&
    (!query.trim() || (d.title + ' ' + d.content).toLowerCase().includes(query.trim().toLowerCase()))
  const results = items
    .filter(filter)
    .sort(
      (a, b) =>
        Number('doc-' + b.source_document_id === selected) -
        Number('doc-' + a.source_document_id === selected),
    )
  const sourceDocs = new Set(items.map((item) => item.source_document_id))
  const savedHashes = new Set(
    data.files.filter((doc) => sourceDocs.has(doc.id) && doc.sha256).map((doc) => doc.sha256),
  )
  const references = (doc: Material) =>
    data.applications.filter((a) => a.documents.some((d) => d.id === doc.id))
  const candidates = writer
    ? uniqueMaterials(
        data.files.filter(
          (doc) =>
            writingType(doc.type) &&
            !isIgnoredPath(doc.filename) &&
            !sourceDocs.has(doc.id) &&
            !savedHashes.has(doc.sha256) &&
            (!category || doc.type === category) &&
            (project === 'all' ||
              (project === 'none'
                ? !references(doc).length
                : references(doc).some((a) => a.id === Number(project)))) &&
            (!query.trim() ||
              (doc.filename + ' ' + typeLabel(doc.type))
                .toLowerCase()
                .includes(query.trim().toLowerCase())),
        ),
      ).sort((a, b) => Number('doc-' + b.id === selected) - Number('doc-' + a.id === selected))
    : []
  const sourceName = draft?.source_document_id
    ? data.files.find((f) => f.id === draft.source_document_id)?.filename
    : ''

  const nameOf = (item: Draft) =>
    item.application_id ? projectNames.get(item.application_id) || tr('原项目已移除') : tr('通用')
  const program =
    draft?.application_id && data.programs.find((p) => p.application_id === draft.application_id)
  const draftCount = useMemo(() => count(draft?.content || ''), [draft?.content])
  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    api<Draft[]>(path)
      .then((r) => {
        if (alive) setItems(r)
      })
      .catch((e) => {
        if (alive) setError(message(e))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [path, reload])
  useEffect(() => {
    let alive = true
    setHistory([])
    setHistoryError('')
    if (writer && draft?.id) {
      api<Revision[]>(path + '/' + draft.id + '/versions')
        .then((r) => {
          if (alive) setHistory(r)
        })
        .catch((e) => {
          if (alive) setHistoryError(message(e))
        })
    }
    return () => {
      alive = false
    }
  }, [path, draft?.id, draft?.version, writer, reload])
  useEffect(() => {
    let alive = true
    if (writer && draft && view === 'sources') {
      setSourceError('')
      api<Draft[]>('/memories')
        .then((r) => {
          if (alive) setMemories(r)
        })
        .catch((e) => {
          if (alive) setSourceError(message(e))
        })
    }
    return () => {
      alive = false
    }
  }, [view, writer, !!draft, reload])
  useEffect(() => {
    if (!dirty) return
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    const navigate = (e: Event) => {
      if (!window.confirm(tr('有未保存的修改，确定离开吗？'))) e.preventDefault()
    }
    window.addEventListener('beforeunload', handler)
    window.addEventListener('atria:before-navigation', navigate)
    return () => {
      window.removeEventListener('beforeunload', handler)
      window.removeEventListener('atria:before-navigation', navigate)
    }
  }, [dirty])
  const change = useCallback((patch: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...patch } : null))
    setDirty(true)
    setSavingError('')
  }, [])
  function pick(target: Draft | null, modified = false) {
    setDraft(target)
    setDirty(modified)
    setPreview(false)
    setOpen(false)
    setSavingError('')
    setConfirmDelete(false)
    setOld(null)
    setView('versions')
    requestAnimationFrame(() => paper.current?.scrollTo(0, 0))
  }
  function close() {
    if (!dirty || window.confirm(tr('放弃本次未保存的修改，返回列表？'))) pick(null)
  }
  function blank(): Draft {
    return {
      title: '',
      content: '',
      application_id: Number(project) || null,
      [classes]: category || (writer ? 'PS' : 'general'),
    }
  }
  async function save(candidate = draft) {
    if (!candidate || pending) return
    if (!candidate.title.trim()) {
      setSavingError(tr('请填写{type}标题。', { type: noun }))
      return
    }
    if (candidate.content.length > limit) {
      setSavingError(tr('正文不能超过 15 万字符，请拆分后保存。'))
      return
    }
    setPending('save')
    setSavingError('')
    try {
      const { id, title, content, application_id, version } = candidate
      const body = {
        title: title.trim(),
        content,
        application_id,
        [classes]: candidate[classes],
        ...(writer && id ? { version } : {}),
        ...(writer && !id && candidate.source_document_id
          ? { source_document_id: candidate.source_document_id }
          : {}),
      }
      const result = await api<Draft>(path + (id ? '/' + id : ''), id ? 'PATCH' : 'POST', body)
      setItems((existing) => [result, ...existing.filter((r) => r.id !== result.id)])
      if (
        !id &&
        candidate.source_document_id &&
        (result.content !== content ||
          result.title !== title.trim() ||
          result.application_id !== application_id ||
          result.type !== candidate.type)
      ) {
        setSavingError(
          tr('另一页面已经保存过这份材料。当前修改仍在此页，请先下载，再打开已保存版本核对。'),
        )
        return
      }
      if (!filter(result)) {
        setProject('all')
        setQuery('')
        setCategory('')
      }
      setDraft(result)
      setDirty(false)
      setOld(null)
      setPreview(false)
      notify(tr('{record}已保存', { record: noun }) + (writer ? ' · v' + result.version : ''))
    } catch (e) {
      setOld(null)
      setSavingError(message(e))
    } finally {
      setPending('')
    }
  }
  async function remove() {
    if (!draft?.id || pending) return
    setPending('delete')
    try {
      await api(path + '/' + draft.id, 'DELETE')
      setItems((existing) => existing.filter((i) => i.id !== draft.id))
      pick(null)
      notify(tr('{record}已删除', { record: noun }))
    } catch (e) {
      notify(message(e))
      setConfirmDelete(false)
    } finally {
      setPending('')
    }
  }
  async function loadDraft(file: File, source?: Material) {
    const local = await inspectFile(file)
    requireCurrent(data.user)
    if (!local.text) throw new Error(local.note || tr('没有可导入的文字，请查看原件。'))
    if (local.partial || local.text.length > limit)
      throw new Error(tr('仅能提取部分正文或已超过 15 万字符。请分段导入。'))
    const docx = /\.docx$/i.test(file.name)
    const content = docx ? await readDocx(file) : local.text
    requireCurrent(data.user)
    if (!content.trim() || content.length > limit) throw new Error(tr('无法完整导入正文，请核对原件。'))
    const title = proposedTitle(file.name)
    if (source) {
      const linked = references(source)
      const linkedId = linked.length === 1 ? linked[0].id : Number(project) || null
      pick({
        title,
        type: source.type,
        source_document_id: source.id,
        application_id: linkedId,
        content,
      })
    } else {
      pick(
        {
          ...blank(),
          ...(writer && writingType(local.type) ? { type: local.type } : {}),
          title,
          content,
        },
        true,
      )
      notify(docx ? tr('已导入正文和基本格式，请核对段落后保存。') : tr('已导入文字，请核对后保存。'))
    }
  }
  async function openMaterial(doc: Material) {
    if (pending) return
    setPending('source-' + doc.id)
    try {
      await loadDraft(await localFile(data.user, doc), doc)
    } catch (e) {
      if (current(data.user)) notify(message(e))
    } finally {
      setPending('')
    }
  }
  async function importFile(file?: File) {
    if (!file || pending) return
    setPending('import')
    try {
      if (isIgnoredPath(file.name)) throw new Error(tr('请移除隐藏、凭据、脚本或备份文件。'))
      if (!/\.(?:md|txt|docx|pdf|markdown)$/i.test(file.name) || file.size > 20 * 1024 * 1024)
        throw new Error(tr('请选择不超过 20 MB 的 PDF、DOCX、MD 或 TXT 文件。'))
      let source: Material | undefined
      if (writer) {
        const similar = data.files.filter((d) => d.size === file.size && d.sha256 && writingType(d.type))
        if (similar.length) {
          const hash = await contentHash(file)
          requireCurrent(data.user)
          const originals = similar.filter((d) => d.sha256 === hash)
          const prior = items.find((i) => originals.some((d) => d.id === i.source_document_id))
          if (prior) {
            pick(prior)
            notify(tr('已打开这份原件对应的已保存文稿。'))
            return
          }
          source = originals[0]
        }
      }
      await loadDraft(file, source)
    } catch (e) {
      notify(message(e))
    } finally {
      setPending('')
    }
  }
  async function downloadWord() {
    if (!draft || pending) return
    setPending('word')
    try {
      await exportDocx(draft)
      notify(tr('已导出 Word 文稿，请核对版式。'))
    } catch {
      notify(tr('导出失败，请下载 Markdown 备份。'))
    } finally {
      setPending('')
    }
  }
  function insert(prefix: string, suffix = '', fallback = '', asText = false) {
    if (!draft || pending) return
    const field = editor.current
    const start = field?.selectionStart ?? draft.content.length
    const end = field?.selectionEnd ?? start
    const addBlock = !suffix && !asText
    const first = addBlock ? draft.content.lastIndexOf('\n', start - 1) + 1 : start
    const chosen = draft.content.slice(first, end)
    const text = asText ? fallback : chosen || fallback
    const addition = prefix + (addBlock ? text.replaceAll('\n', '\n' + prefix) : text) + suffix
    const content = draft.content.slice(0, first) + addition + draft.content.slice(asText ? first : end)
    if (content.length > limit) {
      notify(tr('加入素材后超过 15 万字符，请先缩短正文。'))
      return
    }
    change({ content })
    setPreview(false)
    setOpen(false)
    requestAnimationFrame(() => {
      const el = editor.current
      if (!el) return
      el.focus()
      const last = first + addition.length - suffix.length
      el.setSelectionRange(asText ? last : first + prefix.length, last)
    })
  }
  const projectOptions = Array.from(projectNames, ([id, name]) => (
    <option key={id} value={id}>
      {name}
    </option>
  ))
  const typeOptions = Object.entries(types).map(([key, name]) => (
    <option key={key} value={key}>
      {tr(name)}
    </option>
  ))
  const material = memories.filter(
    (note) => !note.application_id || note.application_id === draft?.application_id,
  )
  const showTab = (tab: typeof view) => {
    setView(tab)
    setOpen(true)
  }
  return (
    <>
      <section className="center editor-center" ref={paper}>
        {!draft ? (
          <>
            <Banner
              title={writer ? tr('文书工作台') : tr('知识库与记忆')}
              sub={
                writer
                  ? tr('按申请管理文稿，保留每次保存的版本。')
                  : tr('记录申请偏好、核实过的项目经历和资料来源。在文书工作台可以按需引用。')
              }
            >
              <div className="row wrap">
                <input
                  type="file"
                  hidden
                  ref={input}
                  aria-label={tr('选择导入文稿')}
                  accept=".docx,.md,.markdown,.txt,.pdf"
                  onChange={(e) => {
                    void importFile(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
                <button
                  className="secondary"
                  disabled={!!pending || loading}
                  onClick={() => input.current?.click()}
                >
                  <FileUp />
                  {pending === 'import' ? tr('导入中…') : tr('导入文件')}
                </button>
                <button
                  className="primary"
                  disabled={!!pending || loading}
                  onClick={() => pick(blank())}
                >
                  <Plus />
                  {tr('新建{type}', { type: noun })}
                </button>
              </div>
            </Banner>
            <div className="editor-filters">
              <label>
                <Search size={16} />
                <input
                  type="search"
                  aria-label={tr('搜索{type}', { type: noun })}
                  placeholder={tr('搜索标题或正文')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <select
                aria-label={tr('按申请项目筛选')}
                value={project}
                onChange={(e) => setProject(e.target.value)}
              >
                <option value="all">{tr('全部项目')}</option>
                <option value="none">{tr('通用')}</option>
                {projectOptions}
              </select>
              <select
                aria-label={tr('按类型筛选')}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">{tr('全部类型')}</option>
                {typeOptions}
              </select>
            </div>
            {!loading && !error && candidates.length > 0 && (
              <section className="filing-drafts">
                <h2>
                  {tr('本机文书')} <small>{candidates.length}</small>
                </h2>
                <p>{tr('从材料库读取正文。点击「保存版本」才会把文书正文写入账号，原件保持不变。')}</p>
                {candidates.map((doc) => (
                  <button
                    key={doc.id}
                    className="editor-item"
                    disabled={!!pending}
                    onClick={() => void openMaterial(doc)}
                  >
                    <FilePenLine />
                    <span>
                      <strong>{doc.filename}</strong>
                      <small>
                        {typeLabel(doc.type)} {tr('· 原件 v')}
                        {doc.version}
                      </small>
                    </span>
                    <span>
                      <b>{pending === 'source-' + doc.id ? tr('读取中…') : tr('打开编辑')}</b>
                    </span>
                    <ChevronRight size={16} />
                  </button>
                ))}
                {results.length > 0 && (
                  <h2>
                    {tr('已保存文书')} <small>{results.length}</small>
                  </h2>
                )}
              </section>
            )}
            {loading ? (
              <p role="status">{tr('正在读取…')}</p>
            ) : error ? (
              <p role="alert">
                {error}{' '}
                <button className="link" onClick={() => setReload((v) => v + 1)}>
                  {tr('重试')}{' '}
                </button>
              </p>
            ) : results.length === 0 ? (
              candidates.length > 0 ? null : (
                <Empty title={items.length ? tr('没有匹配的记录') : tr('还没有{type}', { type: noun })}>
                  {items.length ? (
                    <button
                      className="link"
                      onClick={() => {
                        setQuery('')
                        setCategory('')
                        setProject('all')
                      }}
                    >
                      {tr('清空筛选')}{' '}
                    </button>
                  ) : (
                    <p>
                      {writer
                        ? tr('从空白稿开始，或导入 PDF、DOCX、Markdown 和 TXT 文稿。')
                        : tr('可以先记下目标地区、想做的工作或某次项目里你负责的部分。')}
                    </p>
                  )}
                </Empty>
              )
            ) : (
              results.map((row) => (
                <button
                  className="editor-item"
                  key={row.id}
                  onClick={() => pick(row)}
                  disabled={!!pending}
                >
                  {writer ? <FilePenLine /> : <BookMarked />}
                  <span>
                    <strong>{row.title}</strong>
                    <small>
                      {tr(types[row[classes] || ''] || '') || row[classes]} · {nameOf(row)}
                    </small>
                    {!writer && row.content && <small>{row.content.slice(0, 150)}</small>}
                  </span>
                  <span>
                    {writer && <b>v{row.version}</b>}
                    <small>{displayDate(row.updated_at)}</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))
            )}
          </>
        ) : (
          <>
            <div className="row between wrap editor-back">
              <button className="link" disabled={!!pending} onClick={close}>
                <ArrowLeft />
                {tr('返回{type}列表', { type: noun })}{' '}
              </button>
              <div className="row wrap">
                <small>
                  {dirty
                    ? tr('尚未保存')
                    : draft.id
                      ? writer
                        ? tr('已保存 · v') + draft.version
                        : tr('已保存')
                      : tr('新草稿')}
                </small>
                <button
                  className="primary"
                  disabled={!!pending || (!dirty && !!draft.id)}
                  onClick={() => void save()}
                >
                  <Save />
                  {pending === 'save' ? tr('保存中…') : writer ? tr('保存版本') : tr('保存记忆')}
                </button>
              </div>
            </div>
            {sourceName && (
              <p className="filing-source">
                {tr('来源为')} {sourceName}。
                {draft.id
                  ? tr('继续保存会生成文书新版本。')
                  : tr('当前仅在本机编辑，保存版本会将正文写入账号。')}
              </p>
            )}
            <fieldset
              className="editor-fields"
              disabled={!!pending}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault()
                  if (dirty) void save()
                }
              }}
            >
              <input
                className="editor-title"
                aria-label={tr('{type}标题', { type: noun })}
                maxLength={500}
                placeholder={tr('{type}标题', { type: noun })}
                value={draft.title}
                onChange={(e) => change({ title: e.target.value })}
              />
              <div className="editor-options">
                <select
                  aria-label={tr('关联申请')}
                  value={draft.application_id ?? ''}
                  onChange={(e) => change({ application_id: Number(e.target.value) || null })}
                >
                  <option value="">{tr('通用，不关联申请')}</option>
                  {projectOptions}
                </select>
                <select
                  aria-label={tr('{type}类型', { type: noun })}
                  value={draft[classes]}
                  onChange={(e) => change({ [classes]: e.target.value })}
                >
                  {draft[classes] && !types[draft[classes]] && <option>{draft[classes]}</option>}
                  {typeOptions}
                </select>
              </div>
              {writer &&
                program &&
                !draft.content &&
                !preview &&
                (draft.type === 'PS' || draft.type === 'SOP') && (
                  <StatementStarter
                    key={program.slug}
                    program={program}
                    profile={data.profile}
                    insert={(content) =>
                      change({
                        content,
                        title: draft.title || (draft.type + ' · ' + program.name).slice(0, 500),
                      })
                    }
                  />
                )}
              {savingError && (
                <p role="alert" className="error">
                  {savingError}
                </p>
              )}
              <div className="row wrap between editor-toolbar">
                <div className="row wrap">
                  {menu.map(([title, Icon, prefix, suffix, fallback]) => (
                    <button
                      key={title}
                      className="icon"
                      type="button"
                      aria-label={tr(title)}
                      title={tr(title)}
                      disabled={preview}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insert(prefix, suffix, tr(fallback))}
                    >
                      <Icon size={16} />
                    </button>
                  ))}
                </div>
                <div className="row wrap">
                  <button className="link" onClick={() => setPreview(!preview)}>
                    {preview ? tr('继续编辑') : tr('预览')}
                  </button>
                  {writer && (
                    <>
                      <CoachButton assistant="writer" text={draft.content} />
                      <button className="link" onClick={() => showTab('sources')}>
                        {tr('引用素材')}{' '}
                      </button>
                      <button className="link" onClick={() => showTab('versions')}>
                        <History size={14} />
                        {tr('历史版本')}{' '}
                      </button>
                    </>
                  )}
                </div>
              </div>
              {preview ? (
                <Preview content={draft.content} />
              ) : (
                <textarea
                  aria-label={tr('{type}正文', { type: noun })}
                  ref={editor}
                  className="editor-paper"
                  spellCheck={writer}
                  placeholder={
                    writer
                      ? tr('在这里写下你的经历、判断和下一步学习目标。支持 Markdown。')
                      : tr('输入要记下的内容，可附来源、日期或链接。')
                  }
                  value={draft.content}
                  onChange={(e) => change({ content: e.target.value })}
                />
              )}
            </fieldset>
            <div className="editor-footer">
              <small>{draftCount}</small>
              <div className="row wrap">
                <button
                  className="secondary"
                  disabled={!draft.content || !!pending}
                  onClick={() =>
                    download(
                      draft,
                      'md',
                      new Blob([draft.content], { type: 'text/markdown;charset=utf-8' }),
                    )
                  }
                >
                  <Download />
                  {tr('下载 MD')}{' '}
                </button>
                <button
                  className="secondary"
                  disabled={!draft.content || !!pending}
                  onClick={() => void downloadWord()}
                >
                  <Download />
                  {pending === 'word' ? tr('导出中…') : tr('导出 DOCX')}
                </button>
                {draft.id && (
                  <button className="link" disabled={!!pending} onClick={() => setConfirmDelete(true)}>
                    <Trash2 size={16} />
                    {tr('删除{type}', { type: noun })}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </section>
      <Pane
        title={
          draft && writer
            ? view === 'versions'
              ? tr('历史版本')
              : tr('引用素材')
            : writer
              ? tr('写作资料')
              : tr('记录说明')
        }
        open={open}
        onClose={() => setOpen(false)}
      >
        <div className="editor-side">
          {!draft || !writer ? (
            <>
              {writer ? (
                <>
                  <h3>{tr('从已确认的经历出发')}</h3>
                  <p>
                    {tr(
                      '个人档案中的实习、项目、奖项和知识库中的笔记可以插入正文。先关联申请，引用时就能看到该项目的素材。',
                    )}{' '}
                  </p>
                  <button className="link" onClick={() => go('memory')}>
                    {tr('打开知识库')} <ChevronRight size={14} />
                  </button>
                </>
              ) : (
                <>
                  <h3>{tr('只记录你想保存的信息')}</h3>
                  <p>
                    {tr(
                      '通用记忆可在所有文书中选用。关联项目的记忆仅在对应的文书下列出。编辑记忆不会改写之前的文稿。',
                    )}{' '}
                  </p>
                  {!draft && (
                    <button className="link" onClick={() => go('writer')}>
                      {tr('打开文书工作台')} <ChevronRight size={14} />
                    </button>
                  )}
                </>
              )}
              <h3>{tr('文稿导入与保存')}</h3>
              <p>
                {tr(
                  '本机提取可编辑的正文。DOCX 导入与导出支持基本文字格式，不保留图片、表格布局或批注。点击保存才会把正文写入账号。',
                )}{' '}
              </p>
            </>
          ) : view === 'versions' ? (
            <>
              <p>{tr('点击版本查看全文。恢复会创建新的版本，保留已有历史。')}</p>
              {historyError ? (
                <p role="alert">
                  {historyError}{' '}
                  <button className="link" onClick={() => setReload((v) => v + 1)}>
                    {tr('重试')}{' '}
                  </button>
                </p>
              ) : !draft.id ? (
                <p>{tr('先保存文稿，再查看版本记录。')}</p>
              ) : (
                history.map((item) => (
                  <button
                    className="editor-version"
                    disabled={!!pending}
                    key={item.version}
                    onClick={() => setOld(item)}
                  >
                    <strong>
                      v{item.version} {item.version === draft.version ? tr('· 当前') : ''}
                    </strong>
                    <span>{item.title}</span>
                    <small>{displayDate(item.created_at)}</small>
                  </button>
                ))
              )}
              <button className="link" onClick={() => showTab('sources')}>
                {tr('查看写作素材')}{' '}
              </button>
            </>
          ) : (
            <>
              <p>{tr('将选中的文字插入光标处。请核对时间和团队中的个人贡献。')}</p>
              <h3>{tr('个人档案')}</h3>
              {Object.entries({
                internships: tr('实习与工作'),
                research: tr('科研与项目'),
                awards: tr('竞赛与获奖'),
                skills: tr('技能与工具'),
                notes: tr('补充说明'),
              }).map(([k, title]) =>
                data.profile[k] ? (
                  <Reference
                    key={k}
                    title={title}
                    content={data.profile[k]}
                    add={(s) => insert('', '', s, true)}
                    disabled={!!pending}
                  />
                ) : null,
              )}
              {!['internships', 'research', 'awards', 'skills', 'notes'].some(
                (k) => data.profile[k],
              ) && <p>{tr('档案中还没有经历素材。')}</p>}
              <h3>{tr('知识库')}</h3>
              {sourceError ? (
                <p role="alert">
                  {sourceError}{' '}
                  <button className="link" onClick={() => setReload((v) => v + 1)}>
                    {tr('重试')}{' '}
                  </button>
                </p>
              ) : material.length ? (
                material.map((m) => (
                  <Reference
                    key={m.id}
                    title={m.title}
                    content={m.content}
                    add={(s) => insert('', '', s, true)}
                    disabled={!!pending}
                  />
                ))
              ) : (
                <p>{tr('暂无通用或当前项目的记忆。')}</p>
              )}
              <button className="link" onClick={() => showTab('versions')}>
                {tr('查看历史版本')}{' '}
              </button>
            </>
          )}
        </div>
      </Pane>
      {old && draft && (
        <Dialog title={tr('历史版本 v') + old.version} onClose={() => setOld(null)}>
          <p>
            {old.title} · {displayDate(old.created_at)}
          </p>
          <div className="editor-old">
            <Preview content={old.content} />
          </div>
          {dirty && <p>{tr('当前还有未保存的修改。请先保存，或返回列表放弃修改，再恢复版本。')}</p>}
          <div className="row between wrap">
            <button className="secondary" onClick={() => setOld(null)}>
              {tr('返回')}{' '}
            </button>
            {old.version !== draft.version && (
              <button
                className="primary"
                disabled={!!pending || dirty}
                onClick={() =>
                  void save({ ...draft, title: old.title, type: old.type, content: old.content })
                }
              >
                <Check size={15} />
                {tr('恢复为新版本')}{' '}
              </button>
            )}
          </div>
        </Dialog>
      )}
      {confirmDelete && draft && (
        <Dialog title={tr('删除{type}', { type: noun })} onClose={() => setConfirmDelete(false)}>
          <p>
            {tr('确定删除「')}
            {draft.title}
            {isEnglish() ? '” ' : '」'}
            {writer ? tr('及其全部历史版本') : ''}
            {tr('吗？此操作无法撤销。')}{' '}
          </p>
          <div className="row between">
            <button disabled={!!pending} className="secondary" onClick={() => setConfirmDelete(false)}>
              {tr('取消')}{' '}
            </button>
            <button disabled={!!pending} className="primary" onClick={() => void remove()}>
              {tr('确认删除')}{' '}
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
function Reference({
  title,
  content,
  add,
  disabled,
}: {
  title: string
  content: string
  add: (text: string) => void
  disabled: boolean
}) {
  return (
    <details className="editor-reference">
      <summary>{title}</summary>
      <p>{content || tr('暂无正文')}</p>
      <button disabled={!content || disabled} className="link" onClick={() => add(content)}>
        <CopyPlus size={15} />
        {tr('插入正文')}{' '}
      </button>
    </details>
  )
}
export function Writer(props: Shared) {
  return <Library {...props} writer />
}
export function Memory(props: Shared) {
  return <Library {...props} writer={false} />
}
