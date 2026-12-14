const { app, dialog, BrowserWindow } = require('electron')
const { serviceUrl } = require('./policy.cjs')
const { launch } = require('./workbench.cjs')
const { services, DOCKER_URL } = require('./services.cjs')
const { createLanguage } = require('./language.cjs')
const { localRuntime } = require('./local.cjs')

// Keep the existing installation identity and Chromium profile across UI renames.
app.setName('Shortlist')
app.enableSandbox()

async function boot() {
  if (process.env.SHORTLIST_URL) return launch(serviceUrl(process.env.SHORTLIST_URL))
  if (!app.requestSingleInstanceLock()) return app.quit()
  app.on('second-instance', () => BrowserWindow.getAllWindows()[0]?.show())
  await app.whenReady()
  const language = createLanguage(app)
  const service = { ...services(app), language }
  if (service.mode === 'docker') return launch(DOCKER_URL, service)
  const runtime = localRuntime(app, (message) => {
    for (const win of BrowserWindow.getAllWindows()) win.destroy()
    dialog.showErrorBox('Atria', language.t(message))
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
  dialog.showErrorBox('Atria', createLanguage(app).t(error.message))
  app.quit()
})
