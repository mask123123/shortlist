'use strict'
const el = (id) => document.getElementById(id)
const command = window.applicationPanel.command
let state, shown
// Only static labels in this bundled sidebar have translation attributes.
// School pages live in a separate, unprivileged renderer.
const labels = []
for (const [key, attr] of [
  ['data-en', null],
  ['data-en-label', 'aria-label'],
  ['data-en-title', 'title'],
]) {
  for (const node of document.querySelectorAll('[' + key + ']')) {
    const zh = attr ? node.getAttribute(attr) : node.textContent
    const en = node.getAttribute(key)
    labels.push(() => {
      if (attr) node.setAttribute(attr, t(zh, en))
      else node.textContent = t(zh, en)
    })
  }
}
function t(zh, en) {
  return state.language === 'en' ? en : zh
}
function fields(n) {
  return n + (n === 1 ? ' field' : ' fields')
}
function text(id, value) {
  el(id).textContent = value
}
function visible(id, condition) {
  el(id).hidden = !condition
}
function checked() {
  return [...el('fields').querySelectorAll('input:checked')].map((box) => box.value)
}
function sync() {
  const n = checked().length
  el('fill').disabled = state.pending || !state.active || !n
  text('fill', n ? t('填入选中的 ' + n + ' 项', 'Fill ' + fields(n)) : t('选择待填项', 'Select fields'))
  el('commit').disabled = state.pending || !state.active || !el('confirm').checked
}
function displayPreview(preview) {
  const rows = preview.fields
  visible('empty', !rows.length)
  visible('autosave', rows.length)
  const list = el('fields')
  list.replaceChildren()
  for (const field of rows) {
    const label = document.createElement('label')
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.value = field.id
    box.checked = true
    const lines = document.createElement('span')
    const key = document.createElement('small')
    key.textContent = field.label
    const value = document.createElement('bdi')
    value.textContent = field.value
    lines.append(key, value)
    label.append(box, lines)
    list.append(label)
  }
  visible('required', preview.missing.length)
  el('manual').replaceChildren()
  for (const item of preview.missing) {
    const li = document.createElement('li')
    li.textContent = item
    el('manual').append(li)
  }
}
for (const key of ['back', 'forward', 'reload', 'scan', 'review', 'cancel', 'fill', 'commit']) {
  el(key).addEventListener('click', () => {
    const data = key === 'fill' ? checked() : key === 'commit' ? el('confirm').checked : undefined
    command(key, data)
  })
}
el('fields').addEventListener('change', sync)
el('confirm').addEventListener('change', sync)
window.applicationPanel.onState((next) => {
  const changed = state?.language !== next.language
  state = next
  if (changed) {
    document.documentElement.lang = state.language
    for (const translate of labels) translate()
  }
  const { active, pending, preview, ticket, committed } = state
  const home = !preview && !ticket && !committed
  for (const key of ['host', 'title', 'school']) text(key, state[key])
  text('message', state.note)
  el('message').dataset.tone = state.tone
  visible('home', home)
  visible('suggestions', !!preview)
  visible('submission', !!ticket)
  visible('sent', committed)
  visible('cancel', !!preview || !!ticket)
  visible('fill', !!preview?.fields.length)
  visible('review', home)
  visible('commit', !!ticket)
  el('scan').disabled = el('review').disabled = !active || pending
  el('cancel').disabled = el('reload').disabled = pending
  for (const key of ['back', 'forward']) el(key).disabled = pending || !state[key]
  const mode = preview ? 'preview' : ticket ? 'submit' : committed ? 'sent' : 'home'
  // Reword counts when the language changes without resetting field choices,
  // the application's review state or its scroll position.
  if (preview && (mode !== shown || changed)) {
    const n = preview.fields.length
    text(
      'count',
      n ? t('找到 ' + n + ' 个空白项', fields(n) + ' available') : t('核对结果', 'Scan results'),
    )
    text(
      'missing',
      t(
        '识别时有 ' + preview.missing.length + ' 个空白必填项',
        preview.missing.length +
          (preview.missing.length === 1 ? ' required field was' : ' required fields were') +
          ' empty at scan',
      ),
    )
  }
  if (mode !== shown) {
    el('confirm').checked = false
    document.querySelector('main').scrollTop = 0
    el('fields').replaceChildren()
    if (preview) displayPreview(preview)
    shown = mode
  }
  if (ticket) {
    text('destination', ticket.host)
    text('submit-label', ticket.label)
    text('summary', t(ticket.count + ' 项', String(ticket.count)))
    text('attachments', t(ticket.files + ' 份', String(ticket.files)))
  }
  sync()
})
