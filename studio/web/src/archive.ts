import { t as tr } from './i18n'
import type { Account, Material } from './client'

// SLBAK001: magic[8] + salt[16] + noncePrefix[8] + manifestBytes[4, big endian].
// AES-GCM records: encrypted JSON manifest (counter 0), then one encrypted file
// per distinct digest in manifest order (counters 1..N). Authenticate the header
// as AAD for every record. All names, account info and digests stay encrypted.
const encoder = new TextEncoder()
const magic = encoder.encode('SLBAK001')
const headerBytes = 36,
  tagBytes = 16,
  manifestLimit = 2 * 1024 * 1024
const fileLimit = 50 * 1024 * 1024
export const batchLimit = 256 * 1024 * 1024

type Version = Pick<Material, 'id' | 'group_id' | 'version' | 'filename' | 'sha256' | 'size'>
type Manifest = { owner: string; created: string; versions: Version[] }
type Progress = (message: string) => void
const invalid = '备份格式无效、文件损坏或版本不受支持。'
async function hash(input: ArrayBuffer) {
  const value = await crypto.subtle.digest('SHA-256', input)
  return Array.from(new Uint8Array(value), (n) => n.toString(16).padStart(2, '0')).join('')
}
const ownerHash = (user: Account) => hash(encoder.encode(JSON.stringify([user.id, user.email])).buffer)

async function derive(password: string, header: Uint8Array<ArrayBuffer>) {
  const bytes = encoder.encode(password)
  try {
    const secret = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey'])
    return await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: header.subarray(8, 24) },
      secret,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
  } finally {
    bytes.fill(0)
  }
}
function params(header: Uint8Array<ArrayBuffer>, index: number) {
  const iv = new Uint8Array(12)
  iv.set(header.subarray(24, 32))
  new DataView(iv.buffer).setUint32(8, index)
  return { name: 'AES-GCM', iv, additionalData: header, tagLength: 128 }
}

function validate(versions: Version[]) {
  if (!Array.isArray(versions) || !versions.length || versions.length > 5000) throw new Error(invalid)
  const unique = new Map<string, Version>()
  const ids = new Set<number>()
  let total = 0
  for (const row of versions) {
    if (
      !row ||
      !Number.isSafeInteger(row.id) ||
      row.id < 1 ||
      ids.has(row.id) ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1 ||
      typeof row.group_id !== 'string' ||
      !row.group_id ||
      typeof row.filename !== 'string' ||
      row.filename.length > 255 ||
      typeof row.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(row.sha256) ||
      !Number.isSafeInteger(row.size) ||
      row.size < 1 ||
      row.size > fileLimit
    )
      throw new Error(invalid)
    ids.add(row.id)
    const previous = unique.get(row.sha256)
    if (previous) {
      if (previous.size !== row.size) throw new Error(invalid)
    } else {
      unique.set(row.sha256, row)
      total += row.size
    }
  }
  if (total > batchLimit) throw new Error(tr('单个备份包最多包含 256 MB 原件，请分批备份。'))
  return { unique, total }
}

export async function pack(
  user: Account,
  versions: Material[],
  originals: Map<string, Blob>,
  password: string,
  progress: Progress,
) {
  const { unique } = validate(versions)
  const manifest: Manifest = {
    owner: await ownerHash(user),
    created: new Date().toISOString(),
    versions: versions.map(({ id, group_id, version, filename, sha256, size }) => ({
      id,
      group_id,
      version,
      filename,
      sha256,
      size,
    })),
  }
  const description = encoder.encode(JSON.stringify(manifest))
  if (description.length + tagBytes > manifestLimit) throw new Error(tr('清单过长，请分批备份。'))
  const header = crypto.getRandomValues(new Uint8Array(headerBytes))
  header.set(magic)
  new DataView(header.buffer).setUint32(32, description.length + tagBytes)
  const key = await derive(password, header)
  const chunks: BlobPart[] = [header, await crypto.subtle.encrypt(params(header, 0), key, description)]
  let index = 0
  for (const [digest, doc] of unique) {
    progress(tr('正在校验并加密原件') + ' ' + ++index + ' / ' + unique.size)
    const original = originals.get(digest)
    if (!original || original.size !== doc.size)
      throw new Error(tr('本机原件缺失或大小异常，请重新导入。'))
    const bytes = await original.arrayBuffer()
    try {
      if ((await hash(bytes)) !== digest) throw new Error(tr('原件与账号指纹不符，请重新导入。'))
      chunks.push(new Blob([await crypto.subtle.encrypt(params(header, index), key, bytes)]))
    } finally {
      new Uint8Array(bytes).fill(0)
    }
  }
  return new Blob(chunks, { type: 'application/octet-stream' })
}

export async function unpack(
  user: Account,
  docs: Material[],
  archive: File,
  password: string,
  progress: Progress,
) {
  if (
    archive.size <= headerBytes + tagBytes ||
    archive.size > batchLimit + manifestLimit + headerBytes + 5000 * tagBytes
  )
    throw new Error(invalid)
  const header = new Uint8Array(await archive.slice(0, headerBytes).arrayBuffer())
  if (!magic.every((n, i) => header[i] === n)) throw new Error(invalid)
  const length = new DataView(header.buffer).getUint32(32)
  if (length <= tagBytes || length > manifestLimit || length + headerBytes > archive.size)
    throw new Error(invalid)
  const key = await derive(password, header)
  let offset = headerBytes
  async function decrypt(size: number, counter: number) {
    const bytes = await archive.slice(offset, offset + size).arrayBuffer()
    offset += size
    try {
      return await crypto.subtle.decrypt(params(header, counter), key, bytes)
    } catch {
      throw new Error(
        counter === 0 ? tr('密码错误或备份文件已损坏。') : tr('原件完整性校验失败，未恢复任何文件。'),
      )
    }
  }
  const json = await decrypt(length, 0)
  let manifest: Manifest
  try {
    manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json))
  } catch {
    throw new Error(invalid)
  }
  if (
    !manifest ||
    typeof manifest.created !== 'string' ||
    !Number.isFinite(Date.parse(manifest.created))
  )
    throw new Error(invalid)
  if (manifest.owner !== (await ownerHash(user)))
    throw new Error(tr('备份与当前账号不匹配，请使用创建备份的账号登录。'))
  const { unique, total } = validate(manifest.versions)
  if (offset + total + tagBytes * unique.size !== archive.size) throw new Error(invalid)
  const byId = new Map(docs.map((d) => [d.id, d]))
  const matches = manifest.versions.filter((v) => {
    const d = byId.get(v.id)
    return (
      d &&
      v.group_id === d.group_id &&
      v.version === d.version &&
      v.size === d.size &&
      v.sha256 === d.sha256 &&
      v.filename === d.filename
    )
  })
  const allowed = new Map(matches.map((d) => [d.sha256, d]))
  if (!allowed.size) throw new Error(tr('此账号中找不到相符的版本，请刷新材料库并核对备份来源。'))
  // Verify every record before allowing any write, even a version since removed from the account.
  const files = new Map<string, File>()
  let index = 0
  for (const [digest, doc] of unique) {
    progress(tr('正在解密并校验原件') + ' ' + ++index + ' / ' + unique.size)
    const bytes = await decrypt(doc.size + tagBytes, index)
    try {
      if ((await hash(bytes)) !== digest) throw new Error(tr('原件指纹校验失败，未恢复任何文件。'))
      const match = allowed.get(digest)
      if (match)
        files.set(digest, new File([bytes], match.filename, { type: 'application/octet-stream' }))
    } finally {
      new Uint8Array(bytes).fill(0)
    }
  }
  return {
    files,
    matches,
    skipped: manifest.versions.length - matches.length,
    created: manifest.created,
  }
}
