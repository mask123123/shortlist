// Loaded only by the isolated production test process. Observe server request lifetimes,
// without storing headers, body, URL, session values or any per-request log.
const { channel } = require('node:diagnostics_channel')
const fs = require('node:fs')
let accepted = 0
let finished = 0
let pending = 0
let peak = 0
let disconnected = 0
let upstreamErrors = Object.create(null)
channel('undici:request:error').subscribe(({ error }) => {
  const code = error.code ?? error.cause?.code
  const key = typeof code === 'string' && /^[A-Z_0-9]{1,64}$/.test(code) ? code : 'UNKNOWN'
  upstreamErrors[key] = (upstreamErrors[key] || 0) + 1
})
channel('http.server.request.start').subscribe(({ request, response }) => {
  if (!request.url.startsWith('/api/v1/') || request.url === '/api/v1/health') return
  accepted++
  pending++
  peak = Math.max(peak, pending)
  let done = false
  function complete() {
    if (done) return
    done = true
    pending--
    if (response.writableFinished) finished++
    else disconnected++
  }
  response.once('finish', complete)
  response.once('close', complete)
})
process.on('SIGUSR2', () => {
  fs.appendFileSync(
    process.env.WEB_METER_FILE,
    JSON.stringify({ accepted, finished, pending, peak, disconnected, upstreamErrors }) + '\n',
  )
  accepted = finished = disconnected = 0
  upstreamErrors = Object.create(null)
  peak = pending
})
