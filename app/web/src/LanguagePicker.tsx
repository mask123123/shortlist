import { Globe2, ChevronDown } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { chooseLanguage, languageSnapshot, serverLanguage, subscribeLanguage } from './i18n'

export function LanguagePicker({ compact = false }: { compact?: boolean }) {
  const { choice, locale } = useSyncExternalStore(subscribeLanguage, languageSnapshot, serverLanguage)
  const english = locale === 'en'
  return (
    <span className={'language-picker' + (compact ? ' compact' : '')}>
      <Globe2 size={16} aria-hidden />
      {!compact && (
        <>
          <span aria-hidden>{english ? 'English' : '简体中文'}</span>
          <ChevronDown size={13} aria-hidden />
        </>
      )}
      <select
        aria-label={english ? 'Language' : '语言'}
        title="简体中文 · English"
        value={choice}
        onChange={(event) => chooseLanguage(event.target.value)}
      >
        <option value="auto">{english ? 'System default' : '跟随系统'}</option>
        <option lang="zh-CN" value="zh-CN">
          简体中文
        </option>
        <option lang="en" value="en">
          English
        </option>
      </select>
    </span>
  )
}
export default LanguagePicker
