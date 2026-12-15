const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const { randomBytes } = require('node:crypto')
const { spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')

const loopback = '127.0.0.1'
const address = (port) => 'http://' + loopback + ':' + port
const portOk = (n) => Number.isInteger(n) && n >= 20000 && n <= 65535

// Persist the web origin, since the browser keys its local file vault by origin.
// Never navigate to an occupied port or silently move the user to an empty vault.
async function preferences(home) {
  const filename = path.join(home, 'installation.json')
  fs.mkdirSync(home, { recursive: true, mode: 0o700 })
  const recovery =
    '本机安装配置丢失或损坏。已停止启动，避免切换材料存储位置。请保留整个 Shortlist 数据目录，从同一工作台的备份恢复 Local/installation.json 后重试。'
  let config = null
  // Detect an old workspace before allocating a new web origin. A sidecar alone
  // can also be evidence of an interrupted restore or an unclean shutdown.
  const entries = fs.readdirSync(home)
  if (entries.includes('installation.json')) {
    try {
      config = JSON.parse(fs.readFileSync(filename, 'utf8'))
    } catch {
      throw Error(recovery)
    }
    if (
      !portOk(config?.port) ||
      typeof config.invite !== 'string' ||
      !/^[A-Za-z0-9_-]{24}$/.test(config.invite)
    ) {
      throw Error(recovery)
    }
  } else if (entries.some((name) => /^workspace\.sqlite3(?:-(?:wal|shm|journal))?$/i.test(name))) {
    throw Error(recovery)
  }
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.on('error', () => reject(Error('本机工作台端口被占用，请关闭冲突的程序后重试。')))
    probe.listen(config?.port ?? 0, loopback, () => {
      const chosen = probe.address().port
      probe.close(() => resolve(chosen))
    })
  })
  if (config) return config
  if (!portOk(port)) throw Error('无法取得独立的本机端口，请重新启动。')
  const initial = { port, invite: randomBytes(18).toString('base64url') }
  fs.writeFileSync(filename, JSON.stringify(initial), { flag: 'wx', mode: 0o600 })
  return initial
}

function checkResult(output, slug) {
  const failedResult = { ok: false, reason: 'unavailable' }
  try {
    const row = JSON.parse(output)
    if (row.ok === false && ['busy', 'invalid', 'unavailable'].includes(row.reason))
      return { ok: false, reason: row.reason }
    const { status, checked_at, changed, total, failed, cached } = row
    if (
      row.ok !== true ||
      row.slug !== slug ||
      !['matched', 'needs_review', 'changed', 'failed'].includes(status) ||
      typeof checked_at !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|\+00:00)$/.test(checked_at) ||
      !Number.isFinite(Date.parse(checked_at)) ||
      !Array.isArray(changed) ||
      !changed.every((key) => typeof key === 'string' && /^[a-z][a-z_0-9]{0,63}$/.test(key)) ||
      !Number.isSafeInteger(total) ||
      total < 1 ||
      !Number.isSafeInteger(failed) ||
      failed < 0 ||
      failed > total ||
      typeof cached !== 'boolean'
    )
      return failedResult
    return { ok: true, slug, status, checked_at, changed, total, failed, cached }
  } catch {
    return failedResult
  }
}

// Spawn only on an explicit request. The checker has its own directory and no workspace secrets.
function catalogChecks(apiFile, home, timeoutMs = 120000) {
  let slugs
  let active
  let stopped = false
  const failure = (reason) => ({ ok: false, reason })

  async function checkProgram(slug) {
    if (stopped) return failure('unavailable')
    if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) return failure('invalid')
    if (active) return failure('busy')
    let child
    try {
      if (!slugs) {
        const file = path.join(path.dirname(apiFile), '_internal/catalog/leads.json')
        slugs = new Set(JSON.parse(fs.readFileSync(file, 'utf8')).map((row) => row.slug))
      }
      if (!slugs.has(slug)) return failure('invalid')
      fs.mkdirSync(home, { recursive: true, mode: 0o700 })
      if (!fs.lstatSync(home).isDirectory()) return failure('unavailable')
      child = spawn(apiFile, ['--catalog-check', slug], {
        cwd: home,
        env: {
          HOME: home,
          PATH: '/usr/bin:/bin',
          LANG: 'en_US.UTF-8',
          CATALOG_REPORT: path.join(home, 'report.json'),
        },
        // stdin is a liveness pipe, never used to transmit configuration.
        stdio: ['pipe', 'pipe', 'ignore'],
      })
    } catch {
      return failure('unavailable')
    }
    let reason
    let deadline
    function cancel(why) {
      if (reason) return
      reason = why
      child.stdin.destroy()
      child.kill('SIGTERM')
      deadline = setTimeout(() => child.kill('SIGKILL'), 1000)
    }
    const done = new Promise((resolve) => {
      const timeout = setTimeout(() => cancel('timeout'), timeoutMs)
      const fail = () => cancel('unavailable')
      const chunks = []
      let size = 0
      child.on('error', fail)
      child.stdin.on('error', fail)
      child.stdout.on('error', fail)
      child.stdout.on('data', (bytes) => {
        if (reason) return
        size += bytes.length
        if (size > 8192) return fail()
        chunks.push(bytes)
      })
      child.once('close', (code) => {
        clearTimeout(timeout)
        clearTimeout(deadline)
        active = undefined
        if (reason) return resolve(failure(reason))
        const line = Buffer.concat(chunks).toString('utf8').trim()
        if (code !== 0 || /[\r\n]/.test(line)) return resolve(failure('unavailable'))
        resolve(checkResult(line, slug))
      })
    })
    active = { done, cancel }
    return done
  }

  async function stop() {
    stopped = true
    if (active) {
      active.cancel('unavailable')
      await active.done
    }
  }
  return { checkProgram, stop }
}

function localRuntime(app, onFailure) {
  const home = path.join(app.getPath('userData'), 'Local')
  const catalogHome = path.join(app.getPath('userData'), 'Catalog')
  const root = app.isPackaged
    ? path.join(process.resourcesPath, 'runtime')
    : path.resolve(__dirname, '../dist/runtime')
  const apiFile = path.join(root, 'api/shortlist-server')
  const catalog = catalogChecks(apiFile, catalogHome)
  const children = new Set()
  let active = false
  let stopping = false
  const token = randomBytes(32).toString('hex')

  function startChild(kind, exe, args, env, config, ready) {
    return new Promise((resolve, reject) => {
      if (stopping) return reject(Error('已取消启动。'))
      const child = spawn(exe, args, {
        cwd: home,
        env: { HOME: home, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', ...env },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      children.add(child)
      // Do not log headers, paths or service output containing personal information.
      const fail = () => reject(Error(kind + '启动失败，请确认安装包完整且本机磁盘可用。'))
      const timer = setTimeout(fail, 45000)
      child.on('error', fail)
      child.once('close', () => {
        clearTimeout(timer)
        children.delete(child)
        fail()
        if (active && !stopping) {
          active = false
          onFailure(kind + '已停止，请重新打开 Shortlist。')
        }
      })
      child.stdin.on('error', fail)
      child.stderr.resume()
      let line = ''
      const read = (bytes) => {
        line = (line + bytes.toString('utf8')).slice(-2048)
        const result = ready(line)
        if (result) {
          clearTimeout(timer)
          child.stdout.removeListener('data', read)
          child.stdout.resume()
          resolve(result)
        }
      }
      child.stdout.on('data', read)
      child.stdin.write(JSON.stringify({ ...config, token }) + '\n')
    })
  }

  async function waitForApi(origin) {
    for (let n = 0; n < 100 && !stopping && children.size; n++) {
      try {
        const response = await fetch(origin + '/api/v1/health', {
          headers: { 'x-shortlist-desktop': token },
          redirect: 'error',
          signal: AbortSignal.timeout(2000),
        })
        if (response.ok && (await response.json()).ok) return
        if (response.status === 403) break
      } catch {
        /* Alembic migrations may still be in progress. */
      }
      await delay(120)
    }
    throw Error('本机服务未就绪，请检查安装目录与本机数据目录后重试。')
  }

  async function start() {
    const webFile = path.join(root, 'web/web-child.cjs')
    if (!fs.existsSync(apiFile) || !fs.existsSync(webFile))
      throw Error('缺少内置服务，请先运行 npm run runtime。')
    const { port, invite } = await preferences(home)
    const origin = address(port)
    const api = await startChild(
      '本机数据库服务',
      apiFile,
      [],
      {
        CATALOG_REPORT: path.join(catalogHome, 'report.json'),
      },
      { origin, invite, user_home: app.getPath('home') },
      (output) => {
        const number = Number(output.split('\n')[0])
        return output.includes('\n') && portOk(number) && number
      },
    )
    await waitForApi(address(api))
    // Next logs its own address only after it successfully binds with allowRetry:false.
    await startChild(
      '工作台',
      process.execPath,
      [webFile],
      { ELECTRON_RUN_AS_NODE: '1' },
      { api, port },
      (output) => output.includes(origin),
    )
    await waitForApi(origin)
    if (children.size !== 2 || stopping) throw Error('本机服务无法启动。')
    active = true
    return { target: origin + '/', invite, token, checkProgram: catalog.checkProgram }
  }

  async function stop() {
    stopping = true
    const checkStopped = catalog.stop()
    await Promise.all(
      [...children].map(
        (child) =>
          new Promise((resolve) => {
            const deadline = setTimeout(() => child.kill('SIGKILL'), 5000)
            child.once('close', () => {
              clearTimeout(deadline)
              resolve()
            })
            child.stdin.end()
          }),
      ),
    )
    await checkStopped
  }
  return { start, stop }
}
module.exports = { localRuntime, preferences, catalogChecks }
