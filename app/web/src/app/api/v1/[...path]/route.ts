import type { NextRequest } from 'next/server'
import { authProxyHeaders, boundedBody, UpstreamGate } from '../../../../upstream'

const upstream = new UpstreamGate()
const imports = new UpstreamGate(6, 48)

function busy() {
  return Response.json(
    { detail: '申请服务繁忙，请稍后再试。' },
    { status: 503, headers: { 'Retry-After': '2', 'Cache-Control': 'no-store' } },
  )
}

/** Keep the HTTP session on the UI origin. The only upstream is fixed at process start. */
async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname
  if (!/^\/api\/v1\/[a-zA-Z0-9_./-]+$/.test(path) || path.includes('..'))
    return new Response(null, { status: 400 })
  // Private service callbacks never go through the browser gateway.
  if (path.startsWith('/api/v1/internal/')) return new Response(null, { status: 404 })
  const target = new URL(process.env.API_ORIGIN || 'http://127.0.0.1:18378')
  target.pathname = path
  target.search = req.nextUrl.search
  const headers = new Headers()
  const limited = /^\/api\/v1\/auth\/(login|register|password)$/.test(path)
  if (process.env.RAILWAY_ENVIRONMENT_ID && req.method === 'POST' && limited) {
    const key = process.env.AUTH_PROXY_KEY
    const verified = key && key.length >= 32 && authProxyHeaders(req.headers, key)
    if (!verified) return new Response(null, { status: 503 })
    for (const [name, value] of Object.entries(verified)) headers.set(name, value)
  }
  const desktopToken = process.env.SHORTLIST_DESKTOP_TOKEN
  if (desktopToken) {
    if (req.headers.get('x-shortlist-desktop') !== desktopToken)
      return new Response(null, { status: 403 })
    headers.set('x-shortlist-desktop', desktopToken)
  }
  const token = req.headers.get('authorization')
  if (path.startsWith('/api/v1/integrations/mcp/') && token) headers.set('authorization', token)
  for (const key of ['origin', 'content-type', 'accept', 'cookie', 'x-shortlist-user']) {
    const v = req.headers.get(key)
    if (v) headers.set(key, v)
  }
  const readOnly = req.method === 'GET' || req.method === 'HEAD'
  const mail = !readOnly && path === '/api/v1/inbox/import'
  const max = mail ? 5 * 1024 * 1024 : 512 * 1024
  if (!readOnly && Number(req.headers.get('content-length')) > max)
    return Response.json({ detail: '文件超过大小限制' }, { status: 413 })
  const releaseImport = mail ? await imports.acquire(req.signal) : undefined
  if (releaseImport === null) return busy()
  let release: (() => void) | null = null
  try {
    release = await upstream.acquire(req.signal)
    if (!release) return busy()
    const body = !readOnly && req.body ? await boundedBody(req.body, max) : undefined
    if (body === 413) return Response.json({ detail: '文件超过大小限制' }, { status: 413 })
    if (body === 408) return Response.json({ detail: '上传超时，请检查网络。' }, { status: 408 })
    req.signal.throwIfAborted()
    // Stop discarded reads. Never replay a mutation or assume the server rolled it back.
    const deadline = AbortSignal.timeout(45000)
    const res = await fetch(target, {
      method: req.method,
      headers,
      body,
      redirect: 'error',
      cache: 'no-store',
      signal: readOnly ? AbortSignal.any([deadline, req.signal]) : deadline,
    })
    const out = new Headers({
      'Cache-Control': 'no-store',
      'Content-Type': res.headers.get('content-type') || 'application/json',
    })
    const retry = res.headers.get('retry-after')
    if (retry) out.set('Retry-After', retry)
    for (const cookie of res.headers.getSetCookie()) out.append('set-cookie', cookie)
    return new Response(res.body, { status: res.status, headers: out })
  } catch {
    return Response.json(
      {
        detail:
          req.method === 'GET'
            ? '无法连接申请服务，请稍后刷新。'
            : '无法确认操作结果，请先刷新核对记录。',
      },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    )
  } finally {
    // Once headers have arrived, the response body can stream without blocking dispatch.
    release?.()
    releaseImport?.()
  }
}
export { proxy as GET, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE }
