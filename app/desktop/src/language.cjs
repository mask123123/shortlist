const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const english = require('./english.json')

function languageFor(locale) {
  return /^zh(?:[-_]|$)/i.test(locale) ? 'zh-CN' : 'en'
}

function valid(choice) {
  return choice === 'auto' || choice === 'en' || choice === 'zh-CN'
}

// Only Shortlist's own labels and diagnostic messages belong here. Never run
// portal HTML, profile values, uploaded documents or invitation codes through t.
function inEnglish(message) {
  if (Object.hasOwn(english, message)) return english[message]
  const validation = /^还有 (\d+) 项未通过学校表单校验。请手动核对必填项、格式和声明。$/.exec(message)
  if (validation)
    return (
      validation[1] +
      (validation[1] === '1' ? ' field needs' : ' fields need') +
      ' attention. Check required fields, formats and declarations.'
    )
  const filled = /^已填写 (\d+) 项。(?:另有 (\d+) 项已变化或无法填写。)?请检查右侧页面。$/.exec(message)
  if (filled) {
    const skipped = filled[2] ? ' ' + filled[2] + ' changed or could not be filled.' : ''
    return (
      'Filled ' +
      filled[1] +
      (filled[1] === '1' ? ' field.' : ' fields.') +
      skipped +
      ' Review the page on the right.'
    )
  }
  return message
}

// Keep a local copy for native startup errors and the offline screen, where the
// web origin and its language preference may not yet be available.
function createLanguage(app) {
  const override = process.argv.find((arg) => arg.startsWith('--lang='))?.slice(7)
  const system = languageFor(override || app.getPreferredSystemLanguages()[0] || app.getLocale())
  const file = path.join(app.getPath('userData'), 'language.json')
  let selected = 'auto'
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (valid(saved)) selected = saved
  } catch {
    // Missing, corrupt or unreadable preferences should never prevent startup.
  }
  const current = () => (selected === 'auto' ? system : selected)
  const t = (message) => (current() === 'en' ? inEnglish(message) : message)
  function set(choice) {
    if (!valid(choice)) throw new TypeError(t('不支持此语言。'))
    if (selected === choice) return false
    const previous = current()
    selected = choice
    const temp = file + '.' + randomUUID()
    try {
      fs.writeFileSync(temp, JSON.stringify(selected), { flag: 'wx', mode: 0o600 })
      fs.renameSync(temp, file)
    } catch {
      // Keep the live UI usable even if the local preference cannot be saved.
      try {
        fs.unlinkSync(temp)
      } catch {}
    }
    return current() !== previous
  }
  return { system, current, t, set }
}

module.exports = { createLanguage, languageFor }
