// Offline document only. Verify the actual isolated world used by the desktop client.
const { app, BrowserWindow, session } = require('electron')
app.setPath('userData', process.env.SHORTLIST_TEST_HOME)
app.enableSandbox()
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) =>
    done({ cancel: !details.url.startsWith('data:') }),
  )
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  await win.loadURL('data:text/html;charset=utf-8,<title>Application Form</title><body></body>')
})
