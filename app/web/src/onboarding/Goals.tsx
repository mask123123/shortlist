import { t, isEnglish } from '../i18n'
import { useRef, useState } from 'react'
import { Check, ChevronDown, Plus, Sparkles, X } from 'lucide-react'
import Landmark from './Landmark'

export const regions: Record<string, string> = {
  'Hong Kong': '香港',
  Singapore: '新加坡',
  UK: '英国',
  USA: '美国',
  Australia: '澳大利亚',
  Canada: '加拿大',
  Germany: '德国',
  France: '法国',
  Netherlands: '荷兰',
  Switzerland: '瑞士',
  Japan: '日本',
  'South Korea': '韩国',
  China: '中国内地',
  Ireland: '爱尔兰',
  Belgium: '比利时',
  Denmark: '丹麦',
  Italy: '意大利',
  'New Zealand': '新西兰',
  'Saudi Arabia': '沙特阿拉伯',
  Sweden: '瑞典',
}
export const subjects: Record<string, string> = {
  'Business Analytics': '商业分析',
  Finance: '金融',
  'Quantitative Finance': '量化金融',
  'Data Science': '数据科学',
  'Computer Science': '计算机科学',
  'Information Systems': '信息系统',
  Economics: '经济学',
  Marketing: '市场营销',
  Management: '管理学',
  Accounting: '会计',
  'Electrical Engineering': '电子工程',
  Statistics: '统计学',
  'Financial Technology': '金融科技',
  Mathematics: '数学',
  'Biomedical Engineering': '生物医学工程',
  'Civil Engineering': '土木工程',
  'Industrial Engineering': '工业工程',
  'Materials Science': '材料科学',
  'Mechanical Engineering': '机械工程',
  'Chemical Engineering': '化学工程',
  Physics: '物理学',
}
export type GoalsData = { intake: string; target_degree: string; countries: string[]; fields: string[] }
const mainCountries = Object.keys(regions).slice(0, 5)
const toggle = (list: string[], value: string) =>
  list.includes(value) ? list.filter((x) => x !== value) : [...list, value]
export function localized(value: string, dict: Record<string, string>) {
  if (!value) return ''
  const trimmed = value.trim()
  return (
    Object.keys(dict).find((k) => dict[k] === trimmed || k.toLowerCase() === trimmed.toLowerCase()) ||
    trimmed
  )
}
const intakes = [
  '2027 Fall',
  '2028 Spring',
  '2028 Fall',
  '2029 Spring',
  '2029 Fall',
  '2030 Spring',
  '2030 Fall',
  '尚未确定',
]
const degrees = ['授课型硕士', '研究型硕士', '博士', '本科', '尚未确定']
export function formatIntake(v: string) {
  if (isEnglish()) return v === '尚未确定' ? t(v) : v.replace(/^(\d{4}) (Fall|Spring)$/, '$2 $1')
  return v.replace(/^(\d{4}) Fall$/, '$1 年秋季').replace(/^(\d{4}) Spring$/, '$1 年春季')
}
export function degreeLabel(value: string) {
  return degrees.includes(value) ? t(value) : value
}
export function goalLabel(value: string, dict: Record<string, string>) {
  return Object.hasOwn(dict, value) ? t(dict[value]) : value
}
function Tokens({
  label,
  dict,
  selected,
  set,
  options,
  placeholder,
}: {
  label: string
  dict: Record<string, string>
  selected: string[]
  set: (arr: string[]) => void
  options: string[]
  placeholder: string
}) {
  const [input, setInput] = useState('')
  const [open, setOpen] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const matches = options.filter(
    (k) =>
      !selected.includes(k) &&
      (k + ' ' + dict[k] + ' ' + t(dict[k])).toLowerCase().includes(input.trim().toLowerCase()),
  )
  const add = (value: string) => {
    const key = localized(value, dict)
    if (key && !selected.includes(key)) set([...selected, key])
    setInput('')
    setOpen(false)
  }
  return (
    <div
      className="ob-tokens"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          if (input.trim()) add(input)
          setOpen(false)
        }
      }}
    >
      <div className="ob-token-field">
        {selected.map((x) => (
          <button
            key={x}
            type="button"
            onClick={() => set(selected.filter((v) => v !== x))}
            aria-label={t('移除{item}', { item: goalLabel(x, dict) })}
          >
            {goalLabel(x, dict)}
            <X size={14} />
          </button>
        ))}
        <input
          ref={field}
          aria-label={label}
          value={input}
          maxLength={60}
          placeholder={!selected.length ? placeholder : ''}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setInput(e.target.value)
            setOpen(true)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (['Enter', ',', '，'].includes(e.key)) {
              e.preventDefault()
              add(input)
            }
            if (e.key === 'Escape') setOpen(false)
            if (e.key === 'Backspace' && !input && selected.length) set(selected.slice(0, -1))
          }}
        />
        <button
          aria-label={t('添加{item}', { item: label })}
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (input.trim()) add(input)
            else {
              field.current?.focus()
              setOpen(true)
            }
          }}
        >
          <Plus size={19} />
        </button>
      </div>
      {open && (
        <div className="ob-choices">
          {matches.map((k) => (
            <button key={k} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => add(k)}>
              {t(dict[k])}
            </button>
          ))}
          {input.trim() && !matches.includes(localized(input, dict)) && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => add(input)}>
              {t('添加「{item}」', { item: input })}
            </button>
          )}
          {!input && (
            <button type="button" onClick={() => setOpen(false)}>
              {t('收起')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export default function Goals({ info, change }: { info: GoalsData; change: (g: GoalsData) => void }) {
  const [more, setMore] = useState(info.countries.some((k) => !mainCountries.includes(k)))
  const other = info.countries.filter((k) => !mainCountries.includes(k))
  return (
    <>
      <div className="ob-grid">
        <label>
          {t('入学时间')}
          <span className="ob-select">
            <select value={info.intake} onChange={(e) => change({ ...info, intake: e.target.value })}>
              {Array.from(new Set([...intakes, info.intake])).map((s) => (
                <option key={s} value={s}>
                  {formatIntake(s)}
                </option>
              ))}
            </select>
            <ChevronDown size={18} />
          </span>
        </label>
        <label>
          {t('申请学位')}
          <span className="ob-select">
            <select
              value={info.target_degree}
              onChange={(e) => change({ ...info, target_degree: e.target.value })}
            >
              {Array.from(new Set([...degrees, info.target_degree])).map((s) => (
                <option key={s} value={s}>
                  {degreeLabel(s)}
                </option>
              ))}
            </select>
            <ChevronDown size={18} />
          </span>
        </label>
      </div>
      <h2>
        {t('想去哪里读书？')} <small>{t('可多选')}</small>
      </h2>
      <div className="ob-regions">
        {[...mainCountries, 'other'].map((k) => {
          const isOther = k === 'other'
          const active = isOther ? other.length > 0 : info.countries.includes(k)
          return (
            <button
              key={k}
              type="button"
              aria-pressed={isOther ? undefined : active}
              aria-expanded={isOther ? more : undefined}
              className={active ? 'ob-selected' : ''}
              onClick={() =>
                isOther ? setMore(!more) : change({ ...info, countries: toggle(info.countries, k) })
              }
            >
              <span>
                <Landmark country={k} />
              </span>
              {isOther ? t('其他地区') : t(regions[k])}
              {active && <Check size={17} strokeWidth={3} aria-hidden />}
            </button>
          )
        })}
      </div>
      {more && (
        <Tokens
          label={t('其他地区')}
          selected={other}
          dict={regions}
          options={Object.keys(regions).slice(5)}
          placeholder={t('选择或输入其他地区')}
          set={(arr) =>
            change({
              ...info,
              countries: Array.from(
                new Set([...info.countries.filter((k) => mainCountries.includes(k)), ...arr]),
              ),
            })
          }
        />
      )}
      <h2>
        {t('感兴趣的专业')} <small>{t('选填')}</small>
      </h2>
      <Tokens
        label={t('意向专业')}
        dict={subjects}
        selected={info.fields}
        options={Object.keys(subjects)}
        placeholder={t('选择专业，或输入后按回车添加')}
        set={(fields) => change({ ...info, fields })}
      />
      <div className="ob-helper">
        <Sparkles size={20} />
        {t('下一步可以导入简历和成绩单，也可以直接手动填写。')}
      </div>
    </>
  )
}
