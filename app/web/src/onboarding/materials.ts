import { t } from '../i18n'
import { extractFields, type Suggestion } from './extraction'

import {
  inferType,
  inspectFile,
  isIgnoredPath,
  rememberPath,
  writingType,
  type FilingType,
} from '../filing'
export const maxFileCount = 100
export const maxFileBytes = 25 * 1024 * 1024
export const maxBatchBytes = 150 * 1024 * 1024
export const groups = [
  ['背景与简历', '个人简历、背景调查表'],
  ['成绩与语言证明', '成绩单、考试成绩报告'],
  ['经历与获奖证明', '实习、项目与竞赛'],
  ['证件与财务材料', '身份证明、资金证明'],
  ['其他材料', '请核对文件后勾选'],
  ['申请文书', '个人陈述、目的陈述与推荐信'],
  ['录取通知书', '进入 Offer 中心，等待核对'],
] as const
export interface Material {
  file: File
  path: string
  group: number
  checked: boolean
}
export interface Reading {
  text: string
  suggestions: Suggestion[]
  note?: string
  type?: FilingType
}
// A scan can report multiple notices. Keep the cached result language-neutral.
export function readingNote(note: string) {
  return note
    .split(/(?<=。) /)
    .map((part) => t(part))
    .join(' ')
}
export const acceptTypes = '.txt,.md,.markdown,.csv,.pdf,.docx,.jpg,.jpeg,.png,.webp'
export function fileSize(bytes: number) {
  return bytes < 1024
    ? bytes + ' B'
    : bytes < 1024 * 1024
      ? Math.ceil(bytes / 1024) + ' KB'
      : (bytes / 1024 / 1024).toFixed(1) + ' MB'
}

export function groupFor(type: FilingType) {
  if (type === '证件与财务') return 3
  if (type === '成绩与证书' || type === '语言与考试') return 1
  if (type === 'CV' || type === '申请表格') return 0
  if (type === '实习与科研') return 2
  if (type === 'Offer') return 6
  if (writingType(type)) return 5
  return 4
}
export function classify(path: string) {
  return groupFor(inferType(path))
}
export function material(file: File, path = file.webkitRelativePath || file.name) {
  const group = classify(path)
  rememberPath(file, path)
  return { file, path, group, checked: group !== 3 && group !== 4 }
}
export function usable(m: Material) {
  const ext = m.file.name.split('.').pop()?.toLowerCase()
  return (
    !!ext &&
    acceptTypes.split(',').includes('.' + ext) &&
    m.file.size > 0 &&
    m.file.size <= maxFileBytes &&
    !isIgnoredPath(m.path)
  )
}

// Resolve data-transfer entries synchronously while the drop event is active.
export async function droppedFiles(data: DataTransfer) {
  const entries = Array.from(data.items)
    .map((item) => item.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e)
  const found: Material[] = []
  let skipped = false,
    visited = 0
  if (!entries.length) return { files: Array.from(data.files).map((file) => material(file)), skipped }
  async function visit(entry: FileSystemEntry, depth = 0): Promise<void> {
    if (++visited > 2000 || depth > 16 || found.length > maxFileCount || isIgnoredPath(entry.name)) {
      skipped = true
      return
    }
    try {
      if (entry.isFile) {
        const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail))
        const candidate = material(file, entry.fullPath.replace(/^\/+/, ''))
        if (usable(candidate)) found.push(candidate)
        else skipped = true
      } else if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader()
        while (true) {
          const chunk = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail))
          if (!chunk.length) break
          for (const sub of chunk) {
            await visit(sub, depth + 1)
            if (found.length > maxFileCount || visited > 2000) {
              skipped = true
              return
            }
          }
        }
      }
    } catch {
      skipped = true
    }
  }
  for (const entry of entries) await visit(entry)
  return { files: found, skipped }
}

export async function readMaterial(item: Material, knownType?: FilingType): Promise<Reading> {
  const { text, type, note, word, partial } = await inspectFile(item.file)
  // A referee, admissions officer or sample essay is not the source of the applicant's profile.
  const excluded = (t: FilingType) =>
    t === 'Offer' || (writingType(t) && t !== 'CV') || t === '证件与财务'
  const skip =
    excluded(type) ||
    (knownType && excluded(knownType)) ||
    /面试|复习笔记|样例|模板|范文|interview|(?:^|[^a-z])(?:sample|template)s?(?:[^a-z]|$)/i.test(
      item.file.name,
    ) ||
    // A truncated form can lose table boundaries, including those of third-party sections.
    (partial && /\.docx$/i.test(item.file.name))
  const suggestions = skip
    ? []
    : extractFields(text, item.file.name, knownType === 'CV' ? knownType : type, word)
  return {
    type,
    text: text.slice(0, 3500),
    suggestions,
    note: note || (!skip && !suggestions.length ? '未找到明确的档案字段，请手动填写。' : undefined),
  }
}
