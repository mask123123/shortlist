const { app, dialog, BrowserWindow } = require('electron')
const { serviceUrl } = require('./policy.cjs')
const { launch } = require('./workbench.cjs')
const { services, DOCKER_URL } = require('./services.cjs')
const { createLanguage } = require('./language.cjs')
const { localRuntime } = require('./local.cjs')

// Keep the existing installation identity and Chromium profile across UI renames.
app.setName('Shortlist')
app.enableSandbox()

async function connectLocal({ root, node }) {
  const target = serviceUrl()
  const health = new URL('/api/v1/health', target)
  const ready = async () => {
    try {
      const response = await fetch(health, { redirect: 'error', signal: AbortSignal.timeout(1000) })
      return response.ok && (await response.json()).ok === true
    } catch {
      return false
    }
  }
  if (!(await ready())) {
    const path = require('node:path')
    const child = require('node:child_process').spawn(
      path.join(root, '.venv/bin/python'),
      ['scripts/shortlist_local.py'],
      {
        cwd: root,
        detached: true,
        stdio: 'ignore',
        env: { HOME: app.getPath('home'), PATH: path.dirname(node) + ':/usr/bin:/bin:/usr/sbin:/sbin' },
      },
    )
    let failed = false
    child.once('error', () => {
      failed = true
    })
    // The browser may still be using these services after the desktop window closes.
    child.unref()
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 250))
      if (await ready()) return launch(target)
      if (failed || child.exitCode !== null) break
    }
    throw Error('无法启动本地工作台，请检查 Shortlist 项目目录和服务端口。')
  }
  return launch(target)
}

async function boot() {
  if (process.env.SHORTLIST_URL) return launch(serviceUrl(process.env.SHORTLIST_URL))
  if (!app.requestSingleInstanceLock()) return app.quit()
  app.on('second-instance', () => BrowserWindow.getAllWindows()[0]?.show())
  await app.whenReady()
  const { launcher } = require('../package.json')
  if (launcher?.origin) return launch(serviceUrl(launcher.origin), { advisor: launcher.advisor })
  if (launcher) return connectLocal(launcher)
  const language = createLanguage(app)
  const service = { ...services(app), language }
  if (service.mode === 'docker') return launch(DOCKER_URL, service)
  const runtime = localRuntime(app, (message) => {
    for (const win of BrowserWindow.getAllWindows()) win.destroy()
    dialog.showErrorBox('Shortlist', language.t(message))
    app.quit()
  })
  let stopped = false
  let stopping = false
  app.on('before-quit', (event) => {
    if (stopped) return
    event.preventDefault()
    if (stopping) return
    stopping = true
    runtime.stop().finally(() => {
      stopped = true
      app.quit()
    })
  })
  const { target, token, invite, checkProgram } = await runtime.start()
  if (!stopping) launch(target, { ...service, token, invite, checkProgram })
}

boot().catch(async (error) => {
  await app.whenReady()
  dialog.showErrorBox('Shortlist', createLanguage(app).t(error.message))
  app.quit()
})
