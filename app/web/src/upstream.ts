import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'

// Only call behind the Railway public edge, which replaces X-Real-IP.
export function authProxyHeaders(headers: Headers, key: string) {
  const ip = headers.get('x-real-ip')
  if (!ip || !isIP(ip) || ip.includes('%')) return null
  return {
    'x-shortlist-client-ip': ip,
    'x-shortlist-ip-signature': createHmac('sha256', key).update(ip).digest('hex'),
  }
}

/** Limit simultaneous upstream dispatches per Web process. No request data is queued here. */
export class UpstreamGate {
  private active = 0
  private limit: number
  private maxWaiting: number
  private waitMs: number
  private waiting = new Set<() => void>()

  constructor(limit = 48, maxWaiting = 2000, waitMs = 12000) {
    this.limit = limit
    this.maxWaiting = maxWaiting
    this.waitMs = waitMs
  }

  async acquire(signal: AbortSignal): Promise<(() => void) | null> {
    if (signal.aborted) return null
    if (this.active < this.limit) return this.slot()
    if (this.waiting.size >= this.maxWaiting) return null
    return new Promise((resolve) => {
      const grant = () => finish(true)
      const cancel = () => finish(false)
      const timer = setTimeout(cancel, this.waitMs)
      const finish = (accepted: boolean) => {
        this.waiting.delete(grant)
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        resolve(accepted ? this.slot() : null)
      }
      this.waiting.add(grant)
      signal.addEventListener('abort', cancel, { once: true })
    })
  }

  private slot() {
    this.active++
    let released = false
    return () => {
      if (released) return
      released = true
      this.active--
      const next = this.waiting.values().next().value
      next?.()
    }
  }
}

// Request buffering starts after admission. An incomplete upload must never be forwarded.
export async function boundedBody(stream: ReadableStream<Uint8Array>, max: number, timeoutMs = 20000) {
  const reader = stream.getReader()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    void reader.cancel().catch(() => {})
  }, timeoutMs)
  try {
    const parts: Uint8Array[] = []
    let size = 0
    while (true) {
      const chunk = await reader.read()
      if (timedOut) return 408 as const
      if (chunk.done) break
      size += chunk.value.length
      if (size > max) {
        void reader.cancel().catch(() => {})
        return 413 as const
      }
      if (chunk.value.length) parts.push(chunk.value)
    }
    const body = new Uint8Array(size)
    let offset = 0
    for (const part of parts) {
      body.set(part, offset)
      offset += part.length
    }
    return body
  } finally {
    clearTimeout(timer)
    reader.releaseLock()
  }
}
