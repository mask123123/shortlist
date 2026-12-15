import interfaceText from './locales/ui.en.json'
import admissions from './locales/apply.en.json'
import service from './locales/service.en.json'

export type Locale = 'zh-CN' | 'en'
export type LanguageChoice = Locale | 'auto'
const dictionaries: Record<Locale, Record<string, string>> = {
  'zh-CN': {},
  en: { ...service, ...admissions, ...interfaceText },
}
const key = 'shortlist.language'
type Language = { choice: LanguageChoice; locale: Locale }
const initial: Language = { choice: 'auto', locale: 'zh-CN' }
let active = initial
const listeners = new Set<() => void>()
export const languageSnapshot = () => active
export const serverLanguage = () => initial
export const isEnglish = () => active.locale === 'en'
export const locale = () => active.locale
export function subscribeLanguage(callback: () => void) {
  listeners.add(callback)
  return () => {
    listeners.delete(callback)
  }
}

// Translate application copy only. Do not pass document contents or personal data as keys.
export function t(zh: string, params?: Record<string, string | number>): string {
  const dictionary = dictionaries[active.locale]
  const text = Object.hasOwn(dictionary, zh) ? dictionary[zh] : zh
  return params
    ? text.replace(/\{(\w+)\}/g, (token, name) =>
        Object.hasOwn(params, name) ? String(params[name]) : token,
      )
    : text
}

function desktop() {
  return (
    window as Window & {
      shortlist?: {
        systemLanguage?: Locale
        setLanguage?: (choice: LanguageChoice) => Promise<void>
      }
    }
  ).shortlist
}

function valid(value: string | null): LanguageChoice {
  // The FastAPI pages (/ and /workspace/) store 'zh' under the same key.
  if (value === 'zh') return 'zh-CN'
  return value === 'en' || value === 'zh-CN' ? value : 'auto'
}
function apply(choice: LanguageChoice) {
  const system = desktop()?.systemLanguage || navigator.language || 'zh-CN'
  const locale = choice === 'auto' ? (/^zh(?:-|$)/i.test(system) ? 'zh-CN' : 'en') : choice
  if (choice !== active.choice || locale !== active.locale) {
    active = { choice, locale }
    listeners.forEach((listener) => listener())
  }
  document.documentElement.lang = locale
  document.title = isEnglish() ? 'Shortlist · Application workspace' : 'Shortlist · 申请工作台'
  void desktop()
    ?.setLanguage?.(choice)
    ?.catch(() => {})
}

export function chooseLanguage(value: string) {
  const choice = valid(value)
  try {
    localStorage.setItem(key, choice)
  } catch {
    /* Storage may be disabled. Still allow switching for this session. */
  }
  apply(choice)
}

export function watchLanguage() {
  function read() {
    try {
      return valid(localStorage.getItem(key))
    } catch {
      return active.choice
    }
  }
  const sync = (event: StorageEvent) => {
    if (event.key === key || event.key === null) apply(read())
  }
  const detect = () => {
    if (active.choice === 'auto') apply('auto')
  }
  apply(read())
  window.addEventListener('storage', sync)
  window.addEventListener('languagechange', detect)
  return () => {
    window.removeEventListener('storage', sync)
    window.removeEventListener('languagechange', detect)
  }
}

// The API also serves older Chinese automation records. Only known summary formats
// are localized. Task names, private messages and other prose remain verbatim.
export function runSummary(text: string) {
  if (!isEnglish()) return text
  const brief = text.match(
    /^(\d{4}-\d\d-\d\d) · 逾期 (\d+) 项，未来 7 天内 (\d+) 项，未核对邮件 (\d+) 封(?:，待复核提醒 (\d+) 项)?$/,
  )
  if (brief) {
    return (
      t('{date} · 逾期 {overdue} 项，未来 7 天内 {upcoming} 项，未核对邮件 {new} 封', {
        date: brief[1],
        overdue: brief[2],
        upcoming: brief[3],
        new: brief[4],
      }) + (brief[5] ? t('，待复核提醒 {reviews} 项', { reviews: brief[5] }) : '')
    )
  }
  const deadlines = text.match(/^已生成 (\d+) 条截止日任务，跳过 (\d+) 个项目$/)
  return deadlines
    ? t('已生成 {created} 条截止日任务，跳过 {skipped} 个项目', {
        created: deadlines[1],
        skipped: deadlines[2],
      })
    : t(text)
}
