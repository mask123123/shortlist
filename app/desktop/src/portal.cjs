// The local sidebar and the university site live in distinct sandboxed renderers.
// Only the former can select fields or request that a reviewed button be activated.
const { BrowserWindow, WebContentsView, nativeTheme, session, dialog } = require('electron')
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { schoolUrl } = require('./policy.cjs')
const { inspectRequest } = require('./portal-policy.cjs')
const { portalFields } = require('./portal-fields.cjs')

const keys = [
  'name',
  'email',
  'university',
  'major',
  'degree',
  'graduation_year',
  'graduation_month',
  'gpa',
  'gpa_scale',
  'rank',
  'ielts',
  'ielts_min',
  'ielts_listening',
  'ielts_reading',
  'ielts_writing',
  'ielts_speaking',
  'ielts_date',
  'toefl',
  'gre',
  'gre_writing',
  'gmat',
  'work_months',
]
const localFile = pathToFileURL(path.join(__dirname, 'portal.html')).href
const sidebarWidth = 316
const fileUrl = (name) => pathToFileURL(path.join(__dirname, name)).href
function profileFields(data) {
  const copy = {}
  for (const k of keys) {
    const v = data?.[k]
    if (typeof v === 'number' && Number.isFinite(v)) copy[k] = v
    else if (
      typeof v === 'string' &&
      v.trim() &&
      v.length <= 256 &&
      !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(v)
    )
      copy[k] = v.trim()
  }
  return copy
}
function openApplication(
  request,
  item,
  { preferences, lockPermissions, restrictNavigations, schoolSession, language },
) {
  const { t } = language
  const official = schoolUrl(item?.url)
  const address = official && schoolUrl(request?.url, official.school)
  if (
    !address ||
    !Number.isSafeInteger(request.userId) ||
    request.userId < 1 ||
    schoolUrl(request.officialUrl)?.href !== official.href ||
    request.slug !== item.slug ||
    inspectRequest({ url: address.href, method: 'GET', resourceType: 'mainFrame' }, official.school) !==
      'read'
  )
    throw Error(t('请使用目录内的同校 HTTPS 网申入口。不可从付款或递交链接开始。'))
  const profile = profileFields(request.profile)
  const zone = address.school
  const match = (url) => schoolUrl(url, zone)
  const ses = session.fromPartition('application-' + randomUUID(), { cache: false })
  const side = session.fromPartition('review-' + randomUUID(), { cache: false })
  for (const s of [side, ses]) {
    lockPermissions(s)
    s.on('will-download', (event) => event.preventDefault())
  }
  const files = new Set([localFile, fileUrl('portal.js'), fileUrl('portal.css'), fileUrl('logo.svg')])
  side.webRequest.onBeforeRequest((details, done) => done({ cancel: !files.has(details.url) }))
  const win = new BrowserWindow({
    title: t('Shortlist · 辅助网申'),
    width: 1370,
    height: 910,
    minWidth: 940,
    minHeight: 620,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0E192D' : '#F6F8FC',
    show: false,
    fullscreenable: false,
    webPreferences: { ...preferences, session: side, preload: path.join(__dirname, 'portal-panel.cjs') },
  })
  // Keep the destination in the title when the sidebar changes language.
  win.on('page-title-updated', (event) => event.preventDefault())
  const panel = win.webContents
  const view = new WebContentsView({
    webPreferences: {
      ...preferences,
      session: ses,
      preload: path.join(__dirname, 'portal-guard.cjs'),
      disableBlinkFeatures: 'PaymentRequest',
      safeDialogs: true,
      safeDialogsMessage: t('阻止来自学校页面的更多对话框'),
    },
  })
  const site = view.webContents
  win.contentView.addChildView(view)
  const resize = () => {
    const [width, height] = win.getContentSize()
    view.setBounds({ x: sidebarWidth, y: 0, width: Math.max(1, width - sidebarWidth), height })
  }
  win.on('resize', resize)
  resize()
  restrictNavigations(panel, (url) => url === localFile)
  const alive = () => !win.isDestroyed() && !site.isDestroyed() && !panel.isDestroyed()
  let ready = false,
    revision = 0,
    preview = null,
    ticket = null,
    attempt = null,
    prompting = false,
    working = false,
    reviewing = null
  let note = '',
    tone = '',
    pageReady = false,
    guarded = false
  const current = () => alive() && match(site.getURL())
  function update(message, level = '') {
    if (message !== undefined) {
      note = message
      tone = level
    }
    if (!alive() || !ready || panel.getURL() !== localFile) return
    const history = site.navigationHistory
    const host = current()?.host || address.host
    win.setTitle('Shortlist · ' + host + t(' · 辅助网申'))
    panel.send('panel:state', {
      host,
      school: item.school,
      title: item.name,
      slug: item.slug,
      back: history.canGoBack(),
      forward: history.canGoForward(),
      active: !!current() && pageReady && guarded,
      pending: working || prompting || !!reviewing,
      preview,
      ticket: ticket?.details || null,
      committed: !!attempt,
      note: t(note),
      language: language.current(),
      tone,
    })
  }
  function reset() {
    revision++
    preview = ticket = reviewing = null
  }
  function close() {
    if (!win.isDestroyed()) win.destroy()
  }
  win.once('closed', () => {
    ready = false
    reset()
    for (const s of [side, ses]) s.webRequest.onBeforeRequest((_details, done) => done({ cancel: true }))
    if (!site.isDestroyed()) site.close({ waitForBeforeUnload: false })
    for (const s of [side, ses]) {
      s.webRequest.onHeadersReceived(null)
      s.closeAllConnections().catch(() => {})
      s.clearStorageData().catch(() => {})
    }
  })
  panel.on('render-process-gone', close)
  site.on('render-process-gone', close)
  // A form POST opened as a new window must never be converted into a GET.
  restrictNavigations(site, (url) => !!match(url))
  site.setWindowOpenHandler(({ url, postBody }) => {
    if (!postBody && match(url) && !attempt && !prompting) {
      setImmediate(() => {
        if (alive()) site.loadURL(url).catch(() => {})
      })
    } else update('已阻止新窗口。请使用同校的非付款入口。', 'warn')
    return { action: 'deny' }
  })
  site.on('will-prevent-unload', (event) => event.preventDefault())
  site.on('will-navigate', (event, url) => {
    if (!match(url)) update('付款、外站和非安全链接已拦截。', 'warn')
  })
  ses.webRequest.onHeadersReceived((details, done) => {
    const headers = details.responseHeaders || {}
    const csp =
      Object.keys(headers).find((k) => k.toLowerCase() === 'content-security-policy') ||
      'Content-Security-Policy'
    headers[csp] = [
      ...(headers[csp] || []),
      "object-src 'none'; frame-src 'none'; worker-src 'none'; form-action https://" +
        zone +
        ' https://*.' +
        zone,
    ]
    headers['Permissions-Policy'] = ['payment=(),camera=(),microphone=(),geolocation=(),fullscreen=()']
    done({ responseHeaders: headers })
  })
  async function authorize(details) {
    if (!alive()) return false
    const kind = inspectRequest(details, zone)
    const isFinalGet =
      attempt &&
      !attempt.sent &&
      details.method === 'GET' &&
      (details.resourceType === 'mainFrame' ||
        (details.resourceType === 'xhr' && new URL(details.url).pathname === attempt.path))
    if (kind === 'read' && !isFinalGet) return true
    if (kind === 'deny') {
      if (details.resourceType === 'mainFrame' || !['GET', 'HEAD', 'OPTIONS'].includes(details.method))
        update('已拦截付款、外站或无法核验的请求。请检查学校页面。', 'warn')
      return false
    }
    // Approval applies only to this pending request. Neither an earlier fill nor a
    // prior successful write grants a session-wide exception to the network policy.
    if (prompting || !guarded || !current() || details.webContentsId !== site.id || attempt?.sent)
      return false
    const target = match(details.url)
    if (
      !target ||
      (attempt &&
        (attempt.host !== target.host ||
          (attempt.bound &&
            (attempt.path !== new URL(details.url).pathname ||
              (attempt.method && attempt.method !== details.method)))))
    ) {
      update('递交目标已改变，已停止发送。请在学校页面确认。', 'warn')
      return false
    }
    const step = revision,
      from = site.getURL(),
      run = attempt
    const upload = details.uploadData?.some((p) => p.file)
    const dest = new URL(details.url)
    const route = dest.pathname.replace(/[^/a-z_.-][^/]*/gi, '…').slice(0, 128)
    prompting = true
    update('请在系统对话框核对本次发送。')
    try {
      const choice = await dialog.showMessageBox(win, {
        type: run ? 'warning' : 'question',
        message: run ? t('确认向学校递交这份申请？') : t('允许本次向学校发送数据？'),
        detail:
          item.school +
          '\n' +
          item.name +
          '\n\n' +
          details.method +
          '  ' +
          target.host +
          route +
          (upload ? t('\n包含你在网页中选择的附件。') : '') +
          (run
            ? t('\n请确认项目、入学时间、表单和声明。递交后可能无法撤回。')
            : t('\n仅放行这一条请求。它可能用于登录、保存、上传或正式递交。')) +
          t('\n若涉及费用或不确定操作内容，请取消。'),
        buttons: [t('取消'), run ? t('确认递交') : t('允许本次发送')],
        cancelId: 0,
        defaultId: 0,
        noLink: true,
      })
      const allow =
        choice.response === 1 &&
        alive() &&
        revision === step &&
        from === site.getURL() &&
        run === attempt
      if (allow && run) run.sent = true
      if (!allow && run && !run.sent) {
        if (alive() && from === site.getURL()) site.send('school:action', 'denied', run.id)
        attempt = null
      }
      update(
        allow
          ? run
            ? '已放行递交请求。请在右侧核对学校回执，不要重复递交。'
            : '已允许本次发送，请在学校页面检查结果。'
          : '本次发送已取消。请重新核对后再操作。',
        allow ? 'ok' : 'warn',
      )
      return allow
    } finally {
      prompting = false
      update()
    }
  }
  ses.webRequest.onBeforeRequest((details, done) => {
    authorize(details).then(
      (allow) => done({ cancel: !allow }),
      () => done({ cancel: true }),
    )
  })
  schoolSession?.(ses)
  site.on('did-start-navigation', (d) => {
    if (!d.isMainFrame) return
    reset()
    if (!d.isSameDocument) pageReady = false
    if (!attempt) update(d.isSameDocument ? '页面已变化，请重新识别。' : '正在打开学校页面…')
    else update()
  })
  site.on('did-navigate-in-page', (_event, _url, main) => {
    if (main) {
      reset()
      pageReady = true
      update()
    }
  })
  site.on('did-navigate', () => {
    reset()
    guarded = false
    pageReady = false
    update()
  })
  site.on('dom-ready', () => {
    pageReady = true
    update(attempt ? undefined : '')
  })
  site.on('did-fail-load', (_ev, code, _why, _url, main) => {
    if (!main) return
    pageReady = !!current()
    if (code !== -3) update('未能加载页面，请检查网络、网址或学校登录要求。', 'warn')
    else update()
  })
  site.on('did-stop-loading', () => {
    if (current()) pageReady = true
    update()
  })
  site.ipc.on('school:review', (event, kind, body) => {
    if (!alive() || event.senderFrame !== site.mainFrame || !current()) return
    if (kind === 'ready') {
      guarded = true
      return update()
    }
    if (kind === 'payment') return update('付款相关操作已禁用。请勿在此窗口输入支付信息。', 'warn')
    if (kind === 'final') return update('请点左侧「核对递交」，检查后再确认。', 'warn')
    if (kind === 'error') {
      ticket = reviewing = null
      if (attempt && !attempt.sent && !prompting) attempt = null
      return update(String(body).slice(0, 130), 'warn')
    }
    if (kind === 'preview' && reviewing && body?.id === reviewing) {
      const destination = match(body.target)
      reviewing = null
      if (!destination) return update('递交目标不在本校允许范围，或涉及付款。', 'warn')
      ticket = {
        id: body.id,
        path: new URL(destination.href).pathname,
        bound: body.bound === true,
        method: body.method,
        details: { host: destination.host, label: body.label, count: body.count, files: body.files },
      }
      return update('')
    }
    if (kind === 'clicked' && attempt?.id === body && !prompting && !attempt.sent)
      update('已点击学校递交按钮。请核对页面反馈，尚未确认递交成功。')
  })
  const invoke = async (action, fields) => {
    const payload = JSON.stringify({ profile, fields })
    const code = '(' + portalFields.toString() + ')(' + JSON.stringify(action) + ',' + payload + ')'
    return site.executeJavaScriptInIsolatedWorld(1101, [{ code }])
  }
  async function onAction(action, data) {
    if (!alive() || prompting || working || reviewing) return
    if (['back', 'forward', 'reload'].includes(action)) {
      const h = site.navigationHistory
      reset()
      if (action === 'back' && h.canGoBack()) h.goBack()
      if (action === 'forward' && h.canGoForward()) h.goForward()
      if (action === 'reload') {
        // Never replay a POST via reload.
        const url = current()?.href || address.href
        await site.loadURL(url)
      }
      return
    }
    if (!guarded || !current() || !pageReady || attempt) return
    if (action === 'cancel') {
      reset()
      site.send('school:action', 'discard')
      return update('已取消。没有发送申请。')
    }
    if (action === 'review') {
      reset()
      const id = (reviewing = randomUUID())
      site.send('school:action', 'review', id)
      update('正在核对当前页面…')
      setTimeout(() => {
        if (reviewing === id) {
          reviewing = null
          update('无法核对此页面，请先确认学校页面已加载。', 'warn')
        }
      }, 5000).unref()
      return
    }
    if (action === 'commit' && ticket && data === true) {
      attempt = {
        id: ticket.id,
        host: ticket.details.host,
        sent: false,
        bound: ticket.bound,
        path: ticket.path,
        method: ticket.method,
      }
      ticket = null
      site.send('school:action', 'commit', attempt.id)
      update('正在复核，学校回执才是递交依据。')
      return
    }
    if (!['scan', 'fill'].includes(action)) return
    const fields =
      action === 'fill' && Array.isArray(data) && preview
        ? preview.fields.filter((f) => data.includes(f.id))
        : []
    if (action === 'fill' && !fields.length) return
    reset()
    const version = revision
    working = true
    update(action === 'scan' ? '正在识别当前页…' : '正在填写选中项…')
    try {
      const result = await invoke(action, fields)
      if (!alive() || revision !== version) return
      if (result.blocked) return update(result.blocked, 'warn')
      if (action === 'scan') {
        preview = result
        update('')
      } else
        update(
          '已填写 ' +
            result.filled +
            ' 项。' +
            (result.skipped ? '另有 ' + result.skipped + ' 项已变化或无法填写。' : '') +
            '请检查右侧页面。',
          result.skipped ? 'warn' : 'ok',
        )
    } finally {
      working = false
      update()
    }
  }
  panel.ipc.on('panel:action', (event, action, data) => {
    if (!alive() || event.senderFrame !== panel.mainFrame || panel.getURL() !== localFile) return
    onAction(action, data).catch(() => update('操作未完成。请检查页面是否已变化。', 'warn'))
  })
  panel.on('did-finish-load', () => {
    ready = true
    update()
  })
  win.refreshLanguage = () => update()
  win.portalCommand = (action) => onAction(action).catch(() => {})
  panel
    .loadURL(localFile)
    .then(() => {
      if (!alive()) return
      win.show()
      site.loadURL(address.href).catch(() => {
        if (!current()) update('未能打开入口，请检查网址或重试。', 'warn')
      })
    })
    .catch(close)
  return win
}
module.exports = { openApplication }
