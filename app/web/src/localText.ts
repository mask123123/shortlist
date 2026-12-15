import { t as tr } from './i18n'
const MAX_DOC_BYTES = 16 * 1024 * 1024
export type WordTable = { heading: string; rows: string[][] }
export type WordContent = { paragraphs: string[]; tables: WordTable[] }
async function extractDocx(file: File) {
  const { unzipSync, strFromU8 } = await import('fflate')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const xml = unzipSync(bytes, {
    filter: (entry) => entry.name === 'word/document.xml' && entry.originalSize <= MAX_DOC_BYTES,
  })['word/document.xml']
  if (!xml) throw new Error('No document')
  const doc = new DOMParser().parseFromString(strFromU8(xml), 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Invalid Word file')
  // Keep the table structure for profile extraction. One Word cell can contain
  // several paragraphs, and an empty cell must not shift the other columns left.
  const text: string[] = []
  const paragraph = (p: Element) =>
    Array.from(p.getElementsByTagNameNS('*', '*'))
      .map((node) => {
        if (node.localName === 't') return node.textContent
        if (node.localName === 'tab') return '\t'
        if (node.localName === 'br' || node.localName === 'cr') return '\n'
        return ''
      })
      .join('')
      .trim()
  const body = doc.getElementsByTagNameNS('*', 'body')[0]
  if (!body) throw new Error('Invalid Word body')
  const blocks = [body]
  const word: WordContent = { paragraphs: [], tables: [] }
  let heading = ''
  while (blocks.length) {
    const node = blocks.pop()!
    if (node.localName === 'tbl') {
      const rows: string[][] = []
      for (const tr of Array.from(node.children).filter((n) => n.localName === 'tr')) {
        const cells = Array.from(tr.children)
          .filter((child) => child.localName === 'tc')
          .map((cell) =>
            Array.from(cell.getElementsByTagNameNS('*', 'p'))
              .map(paragraph)
              .filter(Boolean)
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim(),
          )
        if (cells.some(Boolean)) {
          rows.push(cells)
          text.push(cells.join('\t'))
        }
      }
      if (rows.length) word.tables.push({ heading, rows })
      heading = ''
    } else if (node.localName === 'p') {
      const line = paragraph(node)
      if (line) {
        text.push(line)
        heading = line.slice(0, 100)
        word.paragraphs.push(line)
      }
    } else {
      for (let i = node.children.length - 1; i >= 0; i--) blocks.push(node.children[i])
    }
  }
  const joined = text.join('\n')
  // Never retain parsed data outside the same local text budget as the preview.
  return { text: joined, word: joined.length <= 180000 ? word : undefined }
}

export async function pdfTask(file: File) {
  const pdf = await import('pdfjs-dist')
  pdf.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'
  return pdf.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true })
}
async function extractPdf(file: File) {
  const task = await pdfTask(file)
  try {
    const doc = await task.promise
    const parts: string[] = []
    for (let i = 1; i <= Math.min(doc.numPages, 20); i++) {
      const page = await doc.getPage(i)
      const { items } = await page.getTextContent()
      let row = ''
      for (const item of items) {
        if (!('str' in item)) continue
        row += item.str
        if (item.hasEOL) {
          parts.push(row)
          row = ''
        }
      }
      if (row) parts.push(row)
      page.cleanup()
    }
    return { text: parts.join('\n'), note: doc.numPages > 20 ? tr('仅读取前 20 页。') : undefined }
  } finally {
    await task.destroy()
  }
}

export type LocalText = { word?: WordContent; text: string; note?: string; partial?: boolean }
export async function readText(file: File): Promise<LocalText> {
  if (!/\.(?:pdf|docx|txt|md|csv|markdown)$/i.test(file.name)) {
    return { text: '', note: tr('图片或不支持的格式无法自动提取文字，请查看原件。') }
  }
  if (file.size > 50 * 1024 * 1024) return { text: '', note: tr('文件过大，请下载原件后查看。') }
  try {
    let result: LocalText
    if (/\.pdf$/i.test(file.name)) result = await extractPdf(file)
    else if (/\.docx$/i.test(file.name)) result = await extractDocx(file)
    else {
      const bytes = await file.slice(0, 500000).arrayBuffer()
      let text = new TextDecoder().decode(bytes)
      if (text.startsWith('\uFFFD\uFFFD') && new Uint8Array(bytes)[0] === 255)
        text = new TextDecoder('utf-16le').decode(bytes)
      else if (text.includes('\uFFFD')) text = new TextDecoder('gb18030').decode(bytes)
      if (text.includes('\u0000')) return { text: '', note: tr('文件含非文本数据，请直接查看原件。') }
      result = { text, note: file.size > 500000 ? tr('仅读取前 500 KB。') : undefined }
    }
    const text = result.text.trim()
    const note = [
      result.note,
      text.length > 180000 ? tr('仅识别前 18 万字。') : '',
      !text ? tr('没有可识别的文字。扫描件请下载原件后核对。') : '',
    ]
      .filter(Boolean)
      .join(' ')
    return {
      word: result.word,
      text: text.slice(0, 180000),
      note,
      partial: !!result.note || text.length > 180000,
    }
  } catch {
    return { text: '', note: tr('无法提取正文，请核对原件是否损坏、加密或仅含图片。') }
  }
}
