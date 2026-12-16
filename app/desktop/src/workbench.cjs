const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, session, shell } = require('electron')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { sameOrigin, schoolUrl, directoryUrl, portalRequestAllowed } = require('./policy.cjs')

const { inspectRequest } = require('./portal-policy.cjs')
const { openApplication } = require('./portal.cjs')
const { createLanguage } = require('./language.cjs')
const { DOCKER_URL, dockerHelp, partition } = require('./services.cjs')
const offline = pathToFileURL(path.join(__dirname, 'offline.html')).href
const preferences = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  webviewTag: false,
  allowRunningInsecureContent: false,
  devTools: !app.isPackaged,
}

function lockPermissions(ses) {
  ses.setPermissionCheckHandler(() => false)
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  ses.setDevicePermissionHandler(() => false)
}

function restrictNavigations(contents, accepts, redirectOutside) {
  contents.on('will-frame-navigate', (event) => {
    if (accepts(event.url)) return
    event.preventDefault()
    if (event.isMainFrame) redirectOutside?.(event.url)
  })
  contents.on('will-redirect', (event) => {
    if (!accepts(event.url)) event.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    redirectOutside?.(url)
    return { action: 'deny' }
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
}

function launch(target, hooks = {}) {
  app.setName('Shortlist')
  if (!app.isReady()) app.enableSandbox()
  const origin = new URL(target).origin
  const appPage = (url) => sameOrigin(url, origin)
  let language
  const t = (message) => language.t(message)
  const windows = new Set()
  let main = null
  let confirming = false
  let portal = null
  let assisted = null
  function endApplication() {
    if (assisted && !assisted.isDestroyed()) assisted.destroy()
    assisted = null
  }
  function programs() {
    if (!catalog) {
      const source = app.isPackaged
        ? require('../package.json').launcher
          ? path.join(__dirname, 'leads.json')
          : path.join(process.resourcesPath, 'runtime/api/_internal/catalog/leads.json')
        : path.resolve(__dirname, '../../server/catalog/leads.json')
      catalog = new Map(JSON.parse(fs.readFileSync(source, 'utf8')).map((row) => [row.slug, row]))
    }
    return catalog
  }
  function catalogItem(slug) {
    if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) return
    return programs().get(slug)
  }
  let connecting = false
  const localInvite = hooks.mode === 'local' && !!hooks.token && !!hooks.invite
  const canCheck = localInvite && typeof hooks.checkProgram === 'function'
  let checking = false
  let catalog
  let showingInvite = false

  async function showInvite() {
    if (!main || !hooks.invite || showingInvite) return
    showingInvite = true
    try {
      main.show()
      const choice = await dialog.showMessageBox(main, {
        type: 'info',
        title: 'Shortlist',
        message: t('本机内测邀请码'),
        detail: hooks.invite,
        buttons: [t('关闭'), t('复制邀请码')],
        cancelId: 0,
        defaultId: 1,
        noLink: true,
      })
      if (choice.response === 1) clipboard.writeText(hooks.invite)
    } finally {
      showingInvite = false
    }
  }

  function keep(win) {
    windows.add(win)
    win.on('closed', () => windows.delete(win))
    return win
  }

  async function external(url) {
    const advisor =
      (origin === 'http://127.0.0.1:18377' && url === 'http://127.0.0.1:8017/') ||
      (hooks.advisor && url === hooks.advisor + '/')
    const pairing = hooks.advisor && /^sms:\+[1-9]\d{6,14}\?&body=LINK$/.test(url)
    const address = advisor || pairing ? new URL(url) : schoolUrl(url) || directoryUrl(url)
    if (!address || confirming || !main || !appPage(main.webContents.getURL())) return
    confirming = true
    try {
      const answer = await dialog.showMessageBox(main, {
        type: 'question',
        title: 'Shortlist',
        message: t(pairing ? '在信息中准备 LINK？请核对号码后自行发送。' : advisor ? '在默认浏览器中打开顾问？' : '在默认浏览器中访问学校官网吗？'),
        detail: address.href,
        buttons: [t('取消'), t(pairing ? '打开信息' : advisor ? '打开顾问' : '打开官网')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      if (answer.response === 1) await shell.openExternal(address.href)
    } catch {
      // Closing the parent while the confirmation sheet is visible cancels the action.
    } finally {
      confirming = false
    }
  }

  async function openSchool(input) {
    const address = schoolUrl(input)
    if (!address) throw new Error(t('仅支持目录内学校的 HTTPS 页面，付款及外站链接不可用。'))
    if (portal && !portal.isDestroyed()) portal.destroy()
    // Non-persistent partitions are unique to one window, including different visits to the same school.
    const ses = session.fromPartition('school-' + randomUUID(), { cache: false })
    lockPermissions(ses)
    ses.on('will-download', (event) => event.preventDefault())
    ses.webRequest.onBeforeRequest((details, done) => {
      done({
        cancel:
          !portalRequestAllowed(details, address.school) ||
          inspectRequest(details, address.school) !== 'read',
      })
    })
    ses.webRequest.onHeadersReceived((details, done) => {
      const headers = details.responseHeaders || {}
      const key =
        Object.keys(headers).find((k) => k.toLowerCase() === 'content-security-policy') ||
        'Content-Security-Policy'
      headers[key] = [
        ...(headers[key] || []),
        "form-action 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'",
      ]
      headers['Permissions-Policy'] = ['payment=(), camera=(), microphone=(), geolocation=()']
      done({ responseHeaders: headers })
    })
    hooks.schoolSession?.(ses)
    const win = keep(
      new BrowserWindow({
        title: t('Shortlist · 学校官网（只读）'),
        width: 1140,
        height: 812,
        minWidth: 720,
        minHeight: 540,
        show: false,
        webPreferences: { ...preferences, session: ses, disableBlinkFeatures: 'PaymentRequest' },
      }),
    )
    portal = win
    win.on('closed', () => {
      if (portal === win) portal = null
      ses.clearStorageData().catch(() => {})
    })
    const contents = win.webContents
    const allowed = (url) => !!schoolUrl(url, address.school)
    restrictNavigations(contents, allowed, (url) => {
      if (allowed(url)) contents.loadURL(url).catch(() => {})
    })
    win.on('page-title-updated', (event) => event.preventDefault())
    win.refreshLanguage = () => {
      const current = schoolUrl(contents.getURL(), address.school)
      if (current) win.setTitle('Shortlist · ' + current.host + t(' · 只读，已禁用表单提交与支付'))
    }
    contents.on('did-navigate', win.refreshLanguage)
    try {
      await contents.loadURL(address.href)
      if (!win.isDestroyed()) win.show()
    } catch {
      if (!win.isDestroyed()) win.destroy()
      throw new Error(t('官网暂时无法访问，或该页面需要只读窗口不支持的功能。'))
    }
  }

  function trusted(event, isExpected) {
    return (
      !!main &&
      !main.isDestroyed() &&
      event.sender === main.webContents &&
      event.senderFrame === main.webContents.mainFrame &&
      isExpected(event.senderFrame.url)
    )
  }

  async function confirmCheck(event, slug) {
    if (!canCheck || !trusted(event, appPage)) return { ok: false, reason: 'unavailable' }
    if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug))
      return { ok: false, reason: 'invalid' }
    if (checking || confirming || showingInvite || switching) return { ok: false, reason: 'busy' }
    checking = true
    try {
      // Display the sealed catalog's school and title, never renderer-provided text or URLs.
      const item = catalogItem(slug)
      if (!item) return { ok: false, reason: 'invalid' }
      const choice = await dialog.showMessageBox(main, {
        type: 'question',
        title: 'Shortlist',
        message: t('检查本项目官网？'),
        detail:
          item.school +
          '\n' +
          item.name +
          (language.current() === 'en' ? ' (' : '（') +
          slug +
          (language.current() === 'en' ? ')\n\n' : '）\n\n') +
          t(
            '仅核对学校公开页面。有近期记录时会使用本机缓存。联网时学校可看到你的 IP 地址和访问的页面。不会登录学校账号，也不会发送档案、材料或浏览器 Cookie。核对结果只保存在这台 Mac 上。',
          ),
        buttons: [t('取消'), t('检查官网')],
        cancelId: 0,
        defaultId: 0,
        noLink: true,
      })
      if (choice.response !== 1 || !trusted(event, appPage)) return { ok: false, reason: 'cancelled' }
      return await hooks.checkProgram(slug)
    } catch {
      return { ok: false, reason: 'unavailable' }
    } finally {
      checking = false
    }
  }

  async function connect() {
    if (connecting || !main || main.isDestroyed()) return
    connecting = true
    const win = main
    try {
      await win.loadURL(target)
    } catch {
      if (!win.isDestroyed()) await win.loadURL(offline)
    } finally {
      connecting = false
      if (!win.isDestroyed()) win.show()
    }
  }

  function createMain() {
    const ses = session.fromPartition(partition(origin, hooks.mode))
    lockPermissions(ses)
    ses.webRequest.onBeforeRequest((details, done) => {
      const url = details.url
      const local =
        url === offline ||
        url === new URL('offline.css', offline).href ||
        url === new URL('offline.js', offline).href ||
        url === new URL('logo.svg', offline).href
      done({
        cancel:
          !local && !appPage(url) && !url.startsWith('blob:' + origin + '/') && !url.startsWith('data:'),
      })
    })
    if (hooks.token || hooks.mode === 'docker') {
      ses.webRequest.onBeforeSendHeaders((details, done) => {
        const headers = details.requestHeaders
        for (const key of Object.keys(headers))
          if (key.toLowerCase() === 'x-shortlist-desktop') delete headers[key]
        if (
          hooks.token &&
          appPage(details.url) &&
          new URL(details.url).pathname.startsWith('/api/v1/')
        ) {
          headers['x-shortlist-desktop'] = hooks.token
        }
        done({ requestHeaders: headers })
      })
      ses.webRequest.onHeadersReceived((details, done) => {
        const headers = details.responseHeaders || {}
        if (appPage(details.url) && details.resourceType === 'mainFrame') {
          headers['Content-Security-Policy'] = [
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
          ]
        }
        done({ responseHeaders: headers })
      })
    }
    const win = keep(
      new BrowserWindow({
        width: 1360,
        height: 900,
        minWidth: 960,
        minHeight: 660,
        show: false,
        title: 'Shortlist',
        ...(process.platform === 'darwin' ? {
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: {x: 18, y: 16},
          vibrancy: 'sidebar',
          visualEffectState: 'followWindow',
          backgroundColor: '#00000000',
        } : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#0E192D' : '#F6F8FC' }),
        webPreferences: {
          ...preferences,
          session: ses,
          preload: path.join(__dirname, 'preload.cjs'),
          additionalArguments: [
            '--shortlist-programs=' + [...programs().keys()].join(','),
            ...(language.system === 'zh-CN' ? ['--shortlist-system-zh'] : []),
            ...(localInvite ? ['--shortlist-local-invite'] : []),
            ...(canCheck ? ['--shortlist-check-program'] : []),
          ],
        },
      }),
    )
    main = win
    win.webContents.on('render-process-gone', endApplication)
    win.webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) endApplication()
    })
    win.on('closed', () => {
      main = null
      endApplication()
      if (portal && !portal.isDestroyed()) portal.destroy()
    })
    restrictNavigations(win.webContents, appPage, external)
    win.webContents.on('did-fail-load', (_event, code, _description, url, top) => {
      if (top && !connecting && code !== -3 && appPage(url) && !win.isDestroyed()) {
        win.loadURL(offline).catch(() => {})
      }
    })
    win.webContents.on('did-navigate', (_event, url, code) => {
      if (appPage(url) && code >= 500) win.loadURL(offline).catch(() => {})
    })
    connect().catch(() => {})
  }

  let switching = false
  async function changeService() {
    if (!main || switching || !hooks.switchTo) return
    switching = true
    const toDocker = hooks.mode === 'local'
    try {
      main.show()
      const choice = await dialog.showMessageBox(main, {
        type: 'warning',
        title: t('切换工作台'),
        message: toDocker ? t('重启并连接本机 Docker 版？') : t('重启并切回本机独立版？'),
        detail:
          t(
            '请先保存当前内容。重启会关闭所有窗口，未保存的更改将丢失。两版的登录状态、档案、材料原件和邀请码相互独立，不会自动迁移。\n\n',
          ) +
          (toDocker
            ? t('请确认已在本机启动可信的 Docker 服务（') + DOCKER_URL + t('）。') + t(dockerHelp)
            : t('独立版使用本机数据。切换后不会停止 Docker 容器。')),
        buttons: [t('取消'), t('重启并切换')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      if (choice.response === 1) hooks.switchTo(toDocker ? 'docker' : 'local')
    } catch {
      if (main) dialog.showErrorBox('Shortlist', t('未能切换服务，请检查数据目录是否可写后重试。'))
    } finally {
      switching = false
    }
  }

  function menus() {
    const refresh = () => {
      const focused = BrowserWindow.getFocusedWindow()
      if (!focused) return
      if (focused === assisted) return assisted.portalCommand('reload')
      if (focused === main && main.webContents.getURL() === offline) connect().catch(() => {})
      else focused.webContents.reload()
    }
    const history = (direction) => {
      if (assisted && BrowserWindow.getFocusedWindow() === assisted)
        return assisted.portalCommand(direction === -1 ? 'back' : 'forward')
      const h = BrowserWindow.getFocusedWindow()?.webContents.navigationHistory
      if (direction === -1 && h?.canGoBack()) h.goBack()
      if (direction === 1 && h?.canGoForward()) h.goForward()
    }
    const template = [
      {
        label: 'Shortlist',
        submenu: [
          { label: t('关于 Shortlist'), role: 'about' },
          { type: 'separator' },
          ...(hooks.invite
            ? [
                {
                  id: 'invite',
                  label: t('查看内测邀请码'),
                  click: showInvite,
                },
                { type: 'separator' },
              ]
            : []),
          { label: t('隐藏 Shortlist'), role: 'hide' },
          { label: t('退出 Shortlist'), role: 'quit' },
        ],
      },
      ...(hooks.mode
        ? [
            {
              label: t('工作台'),
              submenu: [
                {
                  id: 'current-service',
                  label: hooks.mode === 'local' ? t('当前使用本机独立版') : t('当前使用本机 Docker 版'),
                  enabled: false,
                },
                { type: 'separator' },
                {
                  id: 'switch-service',
                  label: hooks.mode === 'local' ? t('连接 Docker 版…') : t('切回本机独立版…'),
                  click: changeService,
                },
                {
                  id: 'docker-invite',
                  label: t('如何获取 Docker 版邀请码'),
                  click: () => {
                    if (main)
                      return dialog.showMessageBox(main, {
                        type: 'info',
                        message: t('Docker 版邀请码'),
                        detail: t(dockerHelp),
                        buttons: [t('知道了')],
                      })
                  },
                },
              ],
            },
          ]
        : []),
      {
        label: t('编辑'),
        submenu: [
          { role: 'undo', label: t('撤销') },
          { role: 'redo', label: t('重做') },
          { role: 'cut', label: t('剪切') },
          { role: 'copy', label: t('复制') },
          { role: 'paste', label: t('粘贴') },
          { role: 'selectAll', label: t('全选') },
        ],
      },
      {
        label: t('视图'),
        submenu: [
          { label: t('重新加载'), accelerator: 'CmdOrCtrl+R', id: 'reload', click: refresh },
          {
            label: t('返回工作台'),
            accelerator: 'CmdOrCtrl+Home',
            id: 'home',
            click: () => {
              if (!main) createMain()
              else {
                main.show()
                connect().catch(() => {})
              }
            },
          },
          { label: t('后退'), accelerator: 'CmdOrCtrl+[', click: () => history(-1) },
          { label: t('前进'), accelerator: 'CmdOrCtrl+]', click: () => history(1) },
          { type: 'separator' },
          { role: 'zoomIn', label: t('放大') },
          { role: 'zoomOut', label: t('缩小') },
          { role: 'resetZoom', label: t('实际大小') },
          { role: 'togglefullscreen', label: t('切换全屏') },
        ],
      },
      {
        label: t('窗口'),
        submenu: [
          { role: 'minimize', label: t('最小化') },
          { role: 'close', label: t('关闭') },
        ],
      },
    ]
    Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  }

  ipcMain.handle('workbench:language', (event, choice) => {
    if (!trusted(event, appPage)) throw Error(t('请从 Shortlist 工作台打开。'))
    if (!language.set(choice)) return
    menus()
    portal?.refreshLanguage()
    assisted?.refreshLanguage()
  })
  ipcMain.handle('workbench:offline-language', (event) => {
    if (!trusted(event, (url) => url === offline)) throw Error(t('无法在此页面重试。'))
    return language.current()
  })
  if (canCheck) ipcMain.handle('workbench:catalog-check', confirmCheck)
  if (localInvite) {
    ipcMain.handle('workbench:invite', (event) => {
      if (!trusted(event, appPage)) throw Error(t('请从本机工作台查看邀请码。'))
      return showInvite()
    })
  }
  ipcMain.handle('workbench:retry', (event) => {
    if (!trusted(event, (url) => url === offline)) throw Error(t('无法在此页面重试。'))
    return connect()
  })
  ipcMain.handle('workbench:apply', (event, request) => {
    if (!trusted(event, appPage)) throw Error(t('请从 Shortlist 工作台打开。'))
    if (assisted && !assisted.isDestroyed()) {
      assisted.show()
      throw Error(t('请先关闭上一个辅助网申窗口，以免丢失未保存的内容。'))
    }
    const current = keep(
      openApplication(request, catalogItem(request?.slug), {
        preferences,
        lockPermissions,
        restrictNavigations,
        language,
        schoolSession: hooks.schoolSession,
      }),
    )
    assisted = current
    current.once('closed', () => {
      if (assisted === current) assisted = null
    })
  })
  ipcMain.handle('workbench:close-application', (event) => {
    if (trusted(event, appPage)) endApplication()
  })
  ipcMain.handle('workbench:school', (event, url) => {
    if (!trusted(event, appPage)) throw Error(t('请从 Shortlist 工作台打开。'))
    return openSchool(url)
  })
  app.on('login', (event) => event.preventDefault())
  app.whenReady().then(() => {
    app.setAboutPanelOptions({ applicationName: 'Shortlist' })
    language = hooks.language || createLanguage(app)
    menus()
    createMain()
    app.on('activate', () => {
      if (!main) createMain()
      else main.show()
    })
  })
  app.on('window-all-closed', () => {
    if (hooks.mode || hooks.token || process.platform !== 'darwin') app.quit()
  })
}

module.exports = { launch }
