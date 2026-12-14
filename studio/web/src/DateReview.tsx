import { t as tr } from './i18n'
import { CalendarClock } from 'lucide-react'
import './date-review.css'

export default function DateReview({
  original,
  reason,
  href,
  checked,
  onChange,
}: {
  original?: string
  reason?: string
  href?: string
  checked: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <div className="review-date">
      <strong>
        <CalendarClock size={17} /> {tr('日期待复核')}
        {original ? ' ' + tr('· 原定') + ' ' + original : ''}
      </strong>
      <p>
        {(reason && tr(reason)) || tr('请先核对适用轮次和日期。')}{' '}
        {href && /^https:\/\//.test(href) && (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {tr('查看项目官网')}{' '}
          </a>
        )}
      </p>
      <label>
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        {tr('我已核对，改用下方手动日期')}{' '}
      </label>
      <small>{tr('确认后按手动日期跟进。未勾选时，保存其他修改会保留原日期。')}</small>
    </div>
  )
}
