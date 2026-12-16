// Sandboxed school preload. No contextBridge API, profile, account context or
// filesystem access. Only this document's isolated world holds its form snapshot.
const { ipcRenderer } = require('electron')
if (process.isMainFrame && location.protocol === 'https:') {
  const send = (kind, body) => ipcRenderer.send('school:review', kind, body)
  const clean = (s) =>
    String(s || '')
      .normalize('NFKC')
      .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  const pay =
    /(?:pay(?:ment|now|fee|pal|bill|card|online|deposit|able now)|\bpay\b|check[-_ ]?out|cashier|(?:credit|debit)[-_ ]?card|card[-_ ]?(?:number|no\b|holder|expiry)|\b(?:stripe|alipay|wechatpay|cvv2?|cvc2?)\b|charge (?:my|the|your|a) card|make a deposit|支付|缴费|交费|繳費|付款|付费|付費|扣款|扣账|信用卡|留位费|留位費)/i
  const final =
    /^(?:(?:confirm (?:and |& )?)?(?:final )?submit(?: (?:my |the |this )?(?:online )?(?:application|form|application form)(?: now)?)?|final submission|confirm submission|submit now|(?:确认|確認|正式|最终|最終|确认并|確認並)?(?:递交|遞交|提交|送出)(?:本次)?(?:申請|申请)?(?:表格|表)?)\s*[.!。›»→]*$/i
  const sel = 'button,input[type=submit],input[type=image],input[type=button],a[href],[role=button]'
  const label = (el) =>
    clean(
      el instanceof HTMLInputElement
        ? el.value || el.alt
        : el.innerText || el.getAttribute('aria-label') || el.title,
    )
  const flags = (el) =>
    el
      ? [
          label(el),
          el.id,
          el.name,
          el.getAttribute('aria-label'),
          el.getAttribute('title'),
          el.getAttribute('href'),
          el.getAttribute('formaction'),
          el.getAttribute('data-action'),
        ]
          .map(clean)
          .join(' ')
      : ''
  const visible = (el) =>
    !!el &&
    el.isConnected &&
    el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    el.getClientRects().length > 0 &&
    !el.closest('[hidden],[inert],[aria-hidden=true],[aria-disabled=true]') &&
    !el.matches(':disabled')
  const card = (el) =>
    !!el &&
    (/^cc-/i.test(el.autocomplete || '') ||
      pay.test(
        [
          el.name,
          el.id,
          el.placeholder,
          el.getAttribute('aria-label'),
          ...Array.from(el.labels || []).map((l) => l.innerText),
        ]
          .map(clean)
          .join(' '),
      ))
  const elements = (form) =>
    [...document.querySelectorAll('input,textarea,select')].filter((el) => !form || el.form === form)
  const hasCard = (form) => elements(form).some((el) => el.type !== 'hidden' && card(el))
  const login = (form) => elements(form).some((el) => el.type === 'password' && visible(el))
  // A generic 'Submit' may be a sign-in challenge or a separate upload step.
  const intermediate = (form) =>
    !!form &&
    (/(?:login|sign[-_ ]?in|otp|upload|verify[-_ ]?(?:code|email))/i.test(
      form.getAttribute('action') || '',
    ) ||
      elements(form).some(
        (el) =>
          visible(el) &&
          /(?:one-time-code|\botp\b|captcha|verification[-_ ]?code|验证码|驗證碼)/i.test(
            [el.autocomplete, el.name, el.id, el.placeholder].join(' '),
          ),
      ))
  const isFinal = (el) =>
    !!el &&
    el.matches(sel) &&
    final.test(label(el)) &&
    !login(el.form) &&
    (!/^(?:submit|提交|送出)$/i.test(label(el)) || !intermediate(el.form))
  const debit =
    /(?:automatic(?:ally)?|auto[ -]?|authori[zs]\w*|upon (?:submission|submitting)|(?:by|on) (?:submission|submitting)|will be|agree to).{0,90}(?:deduct|debit|charg(?:e|ed)|make (?:a )?payment|collect .{0,16}fee)|(?:deduct|debit|charged?|collect).{0,60}(?:automatically|when (?:you )?submit|upon submission|on submission)|(?:提交|递交|遞交|自动|自動|授權|授权).{0,24}(?:扣费|扣款|扣除|扣賬|收费|收費|收取|繳費|缴费)/i
  const isPayment = (el, form) => {
    if (pay.test(flags(el)) || pay.test(form?.getAttribute('action') || '') || hasCard(form)) return true
    if (
      form &&
      elements(form).some(
        (field) =>
          field.type === 'hidden' &&
          (pay.test(field.name) ||
            (/action|method|command|operation|intent/i.test(field.name) && pay.test(field.value))),
      )
    )
      return true
    return (el ? isFinal(el) : !!form) && debit.test(clean(document.body?.innerText))
  }
  let ticket = null
  let permitting = null
  let dispatched = false
  function stop(e, reason) {
    e.preventDefault()
    e.stopImmediatePropagation()
    send(reason)
  }
  function intercept(e) {
    const el =
      e.type === 'submit'
        ? e.submitter
        : e.composedPath().find((node) => node instanceof HTMLElement && node.matches(sel))
    if (!el && e.type !== 'submit') return
    const form = e.type === 'submit' ? e.target : el?.form
    if (isPayment(el, form)) return stop(e, 'payment')
    if (el && el === permitting) return
    if (isFinal(el) || (!el && form && Array.from(form.elements).some(isFinal))) stop(e, 'final')
  }
  // Run before school page handlers. Ordinary navigation, login and draft
  // controls are still usable. The main process checks every network write.
  for (const type of ['click', 'auxclick', 'submit']) window.addEventListener(type, intercept, true)
  for (const type of ['beforeinput', 'paste', 'drop'])
    window.addEventListener(
      type,
      (e) => {
        const el = e.target
        if (el instanceof HTMLElement && el.matches('input,textarea,select') && card(el))
          stop(e, 'payment')
      },
      true,
    )
  const reset = () => {
    ticket = null
  }
  window.addEventListener('pagehide', reset)
  window.addEventListener('hashchange', reset)
  window.addEventListener('popstate', reset)
  function inspect() {
    const buttons = [...document.querySelectorAll(sel)].filter((el) => visible(el) && isFinal(el))
    if (buttons.length !== 1)
      return {
        error: buttons.length
          ? '发现多个递交按钮，请先在学校页面核对。'
          : '没有找到明确的最终递交按钮。请先完成学校页面上的步骤。',
      }
    const button = buttons[0],
      form = button.form
    if (
      isPayment(button, form) ||
      button.getAttribute('target') ||
      button.formTarget ||
      (form?.target && form.target !== '_self')
    )
      return { error: '该操作包含付款或跳转，已停止辅助递交。' }
    const controls = elements(form)
    if (controls.length > 1200) return { error: '此页表单过长，请在学校页面人工核对。' }
    if (controls.some((el) => el.type === 'password'))
      return { error: '此页有密码项，请先在学校页面完成登录。' }
    const invalid = controls.filter((el) => el.willValidate && !el.validity.valid)
    if (invalid.length) {
      invalid.find(visible)?.focus()
      return {
        error: '还有 ' + invalid.length + ' 项未通过学校表单校验。请手动核对必填项、格式和声明。',
      }
    }
    const target =
      button.formAction && button.hasAttribute('formaction')
        ? button.formAction
        : form?.action || button.href || location.href
    const method = (
      button.hasAttribute('formmethod') ? button.formMethod : form?.method || ''
    ).toUpperCase()
    if (
      form &&
      method === 'GET' &&
      controls.some((el) => el.name && !el.disabled && !['button', 'reset', 'submit'].includes(el.type))
    )
      return { error: '此表单会将申请资料写入网址，已停止自动递交。请核对入口。' }
    const bound = !!(
      button.hasAttribute('formaction') ||
      form?.getAttribute('action') ||
      button.getAttribute('href')
    )
    const data = controls.map((el) => [
      el.type,
      el.name,
      el.id,
      el.disabled,
      el.required,
      el.checked,
      el.value,
      el instanceof HTMLSelectElement ? [...el.selectedOptions].map((o) => [o.value, o.label]) : null,
      [...(el.files || [])].map((file) => [file.name, file.size, file.lastModified]),
    ])
    const snapshot = JSON.stringify([
      location.href,
      target,
      method,
      label(button),
      flags(button),
      data,
      document.body.innerText,
    ])
    if (snapshot.length > 2000000) return { error: '该页面过大，无法安全核对。' }
    return {
      button,
      form,
      controls,
      snapshot,
      target,
      method,
      bound,
      details: {
        label: label(button),
        count: controls.filter(
          (el) => visible(el) && !['submit', 'reset', 'button', 'hidden'].includes(el.type),
        ).length,
        files: controls.reduce((n, el) => n + (el.files?.length || 0), 0),
      },
    }
  }
  ipcRenderer.on('school:action', (_event, action, id) => {
    try {
      const previous = ticket
      reset()
      if (action === 'discard') return
      if (action === 'denied' && id === dispatched) {
        dispatched = false
        return
      }
      if (dispatched) return send('error', '本页已触发过递交，请先核对学校回执。')
      const state = inspect()
      if (state.error) return send('error', state.error)
      if (action === 'review') {
        ticket = { ...state, id, expires: Date.now() + 120000 }
        return send('preview', {
          ...state.details,
          id,
          target: state.target,
          method: state.method,
          bound: state.bound,
        })
      }
      if (
        action !== 'commit' ||
        !previous ||
        previous.id !== id ||
        previous.expires < Date.now() ||
        state.button !== previous.button ||
        state.form !== previous.form ||
        state.snapshot !== previous.snapshot ||
        state.controls.some((el, i) => el !== previous.controls[i])
      )
        return send('error', '表单内容已变动或预览过期，请重新核对。')
      dispatched = id
      permitting = state.button
      try {
        HTMLElement.prototype.click.call(state.button)
      } finally {
        permitting = null
      }
      send('clicked', id)
    } catch {
      reset()
      send('error', '无法核对当前表单，请检查学校页面。')
    }
  })
  send('ready')
}
