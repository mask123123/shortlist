// No live Docker or local backend is touched. Only the test process has these replacements.
const { app, dialog, session } = require('electron')
const { DOCKER_URL, partition } = require('../src/services.cjs')
const local = require('../src/local.cjs')
const localTarget = 'http://127.0.0.1:43218/'
app.setPath('userData', process.env.SHORTLIST_TEST_HOME)
globalThis.status = { requests: [], prompts: [], confirm: false, relaunch: false, started: false }
app.relaunch = () => {
  globalThis.status.relaunch = true
}
dialog.showMessageBox = async (_window, options) => {
  globalThis.status.prompts.push(options)
  return { response: globalThis.status.confirm ? 1 : 0 }
}
local.localRuntime = () => ({
  async start() {
    globalThis.status.started = true
    return { target: localTarget, token: 'local-fixture-token', invite: 'local-fixture-invite' }
  },
  async stop() {},
})
app.whenReady().then(() => {
  for (const [mode, target] of [
    ['local', localTarget],
    ['docker', DOCKER_URL],
  ]) {
    const ses = session.fromPartition(partition(new URL(target).origin, mode))
    ses.protocol.handle('http', (request) => {
      globalThis.status.requests.push({
        url: request.url,
        token: request.headers.get('x-shortlist-desktop'),
      })
      return new Response('<title>Fixture</title><h1>' + mode + '</h1>', {
        headers: { 'Content-Type': 'text/html' },
      })
    })
  }
})
require('../src/main.cjs')
