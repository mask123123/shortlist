const { schoolUrl, decoded, paymentToken } = require('./policy.cjs')

const readable = new Set(['mainFrame', 'stylesheet', 'script', 'image', 'font', 'xhr', 'media', 'other'])
const writable = new Set(['mainFrame', 'xhr'])
const utf8 = new TextDecoder('utf-8', { fatal: true })
const limit = 2 * 1024 * 1024
const redirectKey =
  /(?:redirect(?:_?(?:url|uri|to))?|return(?:_?(?:url|uri|to))?|next|callback(?:_?url)?|continue|destination|target|goto|forward|url)$/i

function safeValue(key, value, school) {
  const name = decoded(key)
  const text = decoded(value)
  const field = name.replace(/[\].]+$/, '')
  if (
    !name ||
    name.length > 1024 ||
    /(?:^|[.\[])_?pan$/i.test(field) ||
    (/(?:^|[.\[])_?(?:method|x-http-method-override)$/i.test(field) &&
      /^(?:DELETE|CONNECT|TRACE|PROPFIND)$/i.test(text.trim())) ||
    /(?:encrypted|encoded)(?:payload|body|data)$/i.test(field) ||
    paymentToken(name) ||
    paymentToken(text) ||
    /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(name + text)
  )
    return false
  if (!redirectKey.test(field)) return true
  const target = text.trim()
  if (!target) return true
  if (/^https:\/\//i.test(target)) return !!schoolUrl(target, school)
  return !/\/\/|\\|:|[\0-\x1f]/.test(target)
}

function jsonAllowed(text, school) {
  // Check the spelling on the wire too. JSON.parse would discard earlier duplicate keys.
  if (paymentToken(decoded(text))) return false
  const obj = JSON.parse(text)
  if (!obj || typeof obj !== 'object') return false
  let entries = 0
  function visit(record, depth, prefix = '') {
    if (depth > 16 || (Array.isArray(record) && record.length > 4096)) return false
    for (const [key, value] of Object.entries(record)) {
      const path = prefix + key
      if (++entries > 4096 || !safeValue(path, typeof value === 'string' ? value : '', school))
        return false
      if (value && typeof value === 'object' && !visit(value, depth + 1, path + '.')) return false
    }
    return true
  }
  return visit(obj, 0)
}

function formAllowed(text, school) {
  const rows = text.split('&', 4097)
  return (
    rows.length <= 4096 &&
    rows.every((row) => {
      const index = row.indexOf('=')
      if (index <= 0 || index > 1024 || row.indexOf('=', index + 1) !== -1) return false
      return safeValue(
        row.slice(0, index).replace(/\+/g, ' '),
        row.slice(index + 1).replace(/\+/g, ' '),
        school,
      )
    })
  )
}

// The browser splits file-backed multipart uploads into byte headers, a file reference,
// and more bytes. A NUL sentinel can only originate from an actual file reference.
function multipartAllowed(text, school) {
  const boundary = text.match(/^--[a-z0-9'()+_,./:=?-]{1,70}(?=\r\n)/i)?.[0]
  if (!boundary) return false
  const parts = text.split(boundary, 4099)
  if (
    parts.length < 3 ||
    parts.length > 4098 ||
    parts.shift() !== '' ||
    !/^--(?:\r\n)?$/.test(parts.pop())
  )
    return false
  return parts.every((part) => {
    const split = part.indexOf('\r\n\r\n')
    if (split < 0 || split > 8192 || !part.endsWith('\r\n')) return false
    const header = part
      .slice(0, split)
      .match(
        /^\r\nContent-Disposition: form-data; name="([^"\r\n\0]+)"(?:; filename="([^"\r\n\0]*)")?(?:\r\nContent-Type: [^\r\n\0]+)?$/i,
      )
    if (!header) return false
    const [, name, filename] = header
    const value = part.slice(split + 4, -2)
    if (filename === undefined) return safeValue(name, value, school)
    return safeValue(name, '', school) && (filename ? value === '\0' : value === '')
  })
}

// No bytes from user-selected files are opened or logged. Unknown binary blobs,
// malformed UTF-8, and opaque streaming uploads cannot be reviewed and stay blocked.
function bodyAllowed(chunks, school) {
  if (chunks === undefined) return true
  if (!Array.isArray(chunks) || chunks.length > 256) return false
  if (!chunks.length) return true
  let size = 0
  const pieces = []
  for (const part of chunks) {
    if (!part || typeof part !== 'object' || 'blobUUID' in part) return false
    if (typeof part.file === 'string' && part.file && part.bytes === undefined) {
      pieces.push(Buffer.from([0]))
      continue
    }
    if (!(part.bytes instanceof Uint8Array) || 'file' in part) return false
    size += part.bytes.byteLength
    if (size > limit || part.bytes.includes(0)) return false
    pieces.push(part.bytes)
  }
  const body = utf8.decode(Buffer.concat(pieces))
  if (!body) return true
  if (body.startsWith('--')) return multipartAllowed(body, school)
  if (body.includes('\0')) return false
  if (/^\s*[[{]/.test(body)) return jsonAllowed(body, school)
  return formAllowed(body, school)
}

// Some portals still implement final actions as GET links. Treat explicit actions
// like a mutation, including form parameters, but leave ordinary navigation readable.
function isAction(url) {
  const text = decoded(url)
  return (
    /(?:[/?&;=]|^)(?:submit|finali[sz]e|confirm|withdraw|cancel|accept|decline|register|delete|save)(?:[-_]?(?:application|form|offer|admission|draft|submission))?(?:[./?&#;=_-]|$)/i.test(
      text,
    ) || /递交申请|遞交申請|提交申[请請]|撤[回銷]申[请請]/.test(text)
  )
}

// Only the native confirmation flow can authorize a 'write'. Never persist URLs,
// request bodies, or file paths when reporting an allow/deny result to the toolbar.
function inspectRequest(details, school) {
  try {
    const { method, url, resourceType, initiatorOrigin, uploadData } = details
    if (!school || !schoolUrl(url, school) || !readable.has(resourceType)) return 'deny'
    if (initiatorOrigin !== undefined && !schoolUrl(initiatorOrigin, school)) return 'deny'
    if (
      /[?&;](?:_?method|x-http-method-override)=(?:DELETE|CONNECT|TRACE|PROPFIND)(?:[&#;]|$)/i.test(
        decoded(url),
      )
    )
      return 'deny'
    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      if (uploadData !== undefined && (!Array.isArray(uploadData) || uploadData.length)) return 'deny'
      if (method === 'GET' && isAction(url)) return writable.has(resourceType) ? 'write' : 'deny'
      return 'read'
    }
    if (!writable.has(resourceType) || !['POST', 'PUT', 'PATCH'].includes(method)) return 'deny'
    return bodyAllowed(uploadData, school) ? 'write' : 'deny'
  } catch {
    return 'deny'
  }
}

module.exports = { inspectRequest }
