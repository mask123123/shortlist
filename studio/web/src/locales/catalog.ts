import { isEnglish } from '../i18n'
import { catalogEnglish } from './catalogEnglish'

// Only pass built-in admissions summaries and match feedback here. Official quotations
// and text from a student's own documents should always be displayed verbatim.
export function catalog(text?: string | null) {
  return text && isEnglish() ? catalogEnglish(text) : (text ?? '')
}
