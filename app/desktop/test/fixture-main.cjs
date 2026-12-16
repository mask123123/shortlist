// Test-only entry. This directory is excluded from the packaged application.
const { app, dialog, shell } = require('electron')
const { launch } = require('../src/workbench.cjs')
app.setPath('userData', process.env.SHORTLIST_TEST_HOME)
globalThis.fixture = { prompts: [], opened: [], schoolRequests: [], accept: false }
dialog.showMessageBox = async (_win, { detail }) => {
  globalThis.fixture.prompts.push(detail)
  return { response: globalThis.fixture.accept ? 1 : 0 }
}
shell.openExternal = async (url) => {
  globalThis.fixture.opened.push(url)
}
launch('http://127.0.0.1:' + Number(process.env.SHORTLIST_TEST_PORT) + '/', {
  advisor: 'https://advisor.example',
  schoolSession(ses) {
    // Intercept HTTPS entirely in-process. No university receives a test request.
    ses.protocol.handle('https', (request) => {
      globalThis.fixture.schoolRequests.push([request.url, request.method])
      return new Response(
        '<title>Local school fixture</title><h1>Portal</h1><a id="blocked" href="https://other.example/">other</a><a id="pay" href="/pay">payment</a><a id="next" href="/course">course</a>',
        { headers: { 'content-type': 'text/html; charset=utf-8' } },
      )
    })
  },
})
