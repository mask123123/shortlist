import { t, isEnglish } from '../i18n'
import { classification } from '../academics'
import { useState } from 'react'
import {
  GraduationCap,
  ChartNoAxesColumnIncreasing,
  Globe2,
  CalendarDays,
  FileText,
  ChevronRight,
  LockKeyhole,
  PencilLine,
  TriangleAlert,
  ChevronDown,
  BriefcaseBusiness,
  BookOpen,
  Check,
} from 'lucide-react'
import { fieldTitles, type Field, type Source, type Suggestion, type Values } from './extraction'
import { readingNote, type Reading } from './materials'
import { regions, subjects, degreeLabel, goalLabel, formatIntake, type GoalsData } from './Goals'

export const keys = Object.keys(fieldTitles) as Field[]
type Option = { value: string; source?: Source; derived?: boolean }
export type Decisions = Partial<Record<Field, Option>>
type Options = Partial<Record<Field, Option[]>>
export const ranges: Partial<Record<Field, [number, number, number]>> = {
  gpa: [0, 100, 0.001],
  gpa_scale: [0.001, 100, 0.001],
  graduation_year: [1900, 2200, 1],
  graduation_month: [1, 12, 1],
  ielts: [0, 9, 0.5],
  ielts_min: [0, 9, 0.5],
  ielts_listening: [0, 9, 0.5],
  ielts_reading: [0, 9, 0.5],
  ielts_writing: [0, 9, 0.5],
  ielts_speaking: [0, 9, 0.5],
  toefl: [0, 120, 0.5],
  gre: [0, 340, 1],
  gre_writing: [0, 6, 0.5],
  gmat: [0, 805, 1],
  work_months: [0, 1200, 1],
  budget: [0, 1e12, 0.01],
}
export function resolve(initial: Record<string, any>, suggestions: Suggestion[], choices: Decisions) {
  const values: Values = {}
  const conflicts: Options = {}
  const sources: Partial<Record<Field, Source>> = {}
  let remaining = 0
  for (const key of keys) {
    const original = String(initial[key] ?? '').trim()
    const list: Option[] = original ? [{ value: original, source: initial.sources?.[key] }] : []
    for (const item of suggestions.filter((s) => s.key === key)) {
      const same = list.find((o) => o.value.toLowerCase() === item.value.toLowerCase())
      if (!same) list.push(item)
      else if (!same.source) same.source = item.source
    }
    const chosen = choices[key]
    if (list.length > 1) {
      conflicts[key] = list
      if (!chosen) remaining++
    }
    const answer = chosen || list[0]
    if (answer) {
      values[key] = answer.value
      if (answer.source) sources[key] = answer.source
    }
  }
  return { values, conflicts, sources, remaining }
}

const hint: Partial<Record<Field, string>> = {
  name: '你希望使用的姓名',
  university: '学校全名',
  major: '如 商业分析',
  degree: '如 商学学士',
  graduation_year: '如 2027',
  graduation_month: '1 至 12',
  gpa: '如 85 或 3.6',
  gpa_scale: '如 100 或 4',
  rank: '如 12/80',
  gre_writing: '0 至 6，按 0.5 分填写',
  ielts: '如 6.5',
  ielts_min: '四科齐全时可自动计算',
  ielts_date: 'YYYY-MM-DD 或 YYYY-MM',
  skills: '编程、数据分析、语言和其他工具',
  work_months: '无全职经历填 0',
  internships: '每行一段经历，可补充单位、职位和起止日期',
  research: '写明自己的职责和成果',
  awards: '奖项、级别及获奖时间',
}
const sections: [string, Field[]][] = [
  [
    '基本资料',
    ['name', 'email', 'university', 'major', 'degree', 'rank', 'graduation_year', 'graduation_month'],
  ],
  [
    '成绩与考试',
    [
      'gpa',
      'gpa_scale',
      'academic_grade',
      'honours',
      'ielts',
      'ielts_min',
      'ielts_listening',
      'ielts_reading',
      'ielts_writing',
      'ielts_speaking',
      'ielts_date',
      'gre',
      'gre_writing',
      'toefl',
      'gmat',
      'work_months',
    ],
  ],
  ['申请预算', ['budget']],
  ['经历与补充信息', ['internships', 'research', 'awards', 'skills', 'notes']],
]
const components: Field[] = ['ielts_listening', 'ielts_reading', 'ielts_writing', 'ielts_speaking']
function lowest(values: Values) {
  const scores = components.map((key) => values[key])
  if (scores.some((x) => !x?.trim())) return
  return Math.min(...scores.map(Number))
}
export function validate(values: Values) {
  if (!values.name?.trim()) return { key: 'name', text: t('请填写姓名。') }
  if (values.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim()))
    return { key: 'email', text: t('请检查邮箱地址。') }
  for (const key of keys) {
    const rule = ranges[key]
    const v = values[key]
    if (!v || !rule) continue
    const num = Number(v)
    if (
      !Number.isFinite(num) ||
      num < rule[0] ||
      num > rule[1] ||
      Math.abs(num / rule[2] - Math.round(num / rule[2])) > 0.00001
    ) {
      return {
        key,
        text:
          t('{field}应在 {min} 至 {max} 之间', {
            field: t(fieldTitles[key]),
            min: rule[0],
            max: rule[1],
          }) +
          (rule[2] === 1
            ? t('，请填写整数。')
            : rule[2] === 0.5
              ? t('，按 0.5 分填写。')
              : t('，请核对数值。')),
      }
    }
  }
  if (values.gpa && values.gpa_scale && Number(values.gpa) > Number(values.gpa_scale))
    return { key: 'gpa_scale', text: t('平均成绩不能超过满分，请核对成绩和量表。') }
  if (values.ielts_date) {
    const padded = values.ielts_date.length === 7 ? values.ielts_date + '-01' : values.ielts_date
    const when = new Date(padded + 'T00:00:00Z')
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(padded) ||
      Number.isNaN(when.getTime()) ||
      when.toISOString().slice(0, 10) !== padded
    )
      return { key: 'ielts_date', text: t('请填写有效的雅思日期，如 2026-09 或 2026-09-12。') }
  }
  const minimum = lowest(values)
  if (minimum != null && values.ielts_min && Number(values.ielts_min) !== minimum)
    return { key: 'ielts_min', text: t('四科最低分为 {score}，请核对最低单项。', { score: minimum }) }
  if (values.ielts && values.ielts_min && Number(values.ielts_min) > Number(values.ielts))
    return { key: 'ielts_min', text: t('最低单项不能高于雅思总分。') }
  return null
}
interface Props {
  info: ReturnType<typeof resolve>
  goals: GoalsData
  choices: Decisions
  choose: (k: Field, o: Option) => void
  editing: boolean
  setEditing: (v: boolean) => void
  files: { name: string; reading: Reading }[]
  back: () => void
  english: boolean | null
  setEnglish: (v: boolean | null) => void
  currency: string
  setCurrency: (v: string) => void
}
function displayValue(key: Field, value: string) {
  const label = classification(key)?.[value]
  return label ? t(label) : value
}
export default function Review({
  info,
  goals,
  choices,
  choose,
  editing,
  setEditing,
  files,
  back,
  english,
  setEnglish,
  currency,
  setCurrency,
}: Props) {
  const { values: v, conflicts, sources } = info
  const [opened, setOpened] = useState<Field>()
  const rows: [typeof GraduationCap, string, Field[], string][] = [
    [
      GraduationCap,
      t('学历与专业'),
      ['university', 'major', 'degree'],
      [v.university, v.major, v.degree].filter(Boolean).join(' · '),
    ],
    [
      ChartNoAxesColumnIncreasing,
      t('学业成绩'),
      ['gpa', 'gpa_scale', 'academic_grade', 'honours', 'rank'],
      [
        v.gpa && v.gpa + (v.gpa_scale ? '/' + v.gpa_scale : ''),
        v.academic_grade && t('平均等级 ') + v.academic_grade,
        v.honours && displayValue('honours', v.honours),
        v.rank && t('排名 ') + v.rank,
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    [
      Globe2,
      t('语言与标准化考试'),
      ['ielts', 'ielts_min', ...components, 'ielts_date', 'toefl', 'gre', 'gre_writing', 'gmat'],
      [
        v.ielts && t('雅思 ') + v.ielts,
        v.ielts_date,
        ...components.map((k) => v[k] && t(fieldTitles[k]).replace(/^(雅思|IELTS )/, '') + ' ' + v[k]),
        v.ielts_min && t('最低单项 ') + v.ielts_min,
        v.toefl && t('托福 ') + v.toefl,
        v.gre && 'GRE ' + v.gre,
        v.gre_writing && t('GRE 写作 ') + v.gre_writing,
        v.gmat && 'GMAT ' + v.gmat,
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    [
      CalendarDays,
      t('毕业时间'),
      ['graduation_year', 'graduation_month'],
      isEnglish()
        ? [
            v.graduation_month && /^(0?[1-9]|1[0-2])$/.test(v.graduation_month)
              ? new Intl.DateTimeFormat('en', { month: 'long' }).format(
                  new Date(2000, Number(v.graduation_month) - 1),
                )
              : v.graduation_month,
            v.graduation_year,
          ]
            .filter(Boolean)
            .join(' ')
        : (v.graduation_year ? v.graduation_year + ' 年 ' : '') +
          (v.graduation_month ? v.graduation_month + ' 月' : ''),
    ],
    [
      BriefcaseBusiness,
      t('实习与工作'),
      ['internships', 'work_months'],
      [v.internships, v.work_months && t('工作 {n} 个月', { n: v.work_months })]
        .filter(Boolean)
        .join(' · '),
    ],
    [
      BookOpen,
      t('科研、获奖与技能'),
      ['research', 'awards', 'skills'],
      [v.research, v.awards, v.skills].filter(Boolean).join(' · '),
    ],
  ]
  const hasConflict = Object.keys(conflicts).length > 0
  const needNotes = files.filter((f) => f.reading.note)
  const edit = (key: Field) => {
    setEditing(true)
    requestAnimationFrame(() => document.getElementById('ob-' + key)?.focus())
  }
  return (
    <>
      <div className="ob-goal-line">
        <span>
          {[
            formatIntake(goals.intake),
            degreeLabel(goals.target_degree),
            ...goals.countries.map((k) => goalLabel(k, regions)),
            ...goals.fields.map((k) => goalLabel(k, subjects)),
          ].join(' · ')}
        </span>
        <button type="button" onClick={back}>
          {t('修改目标')}
        </button>
      </div>
      {needNotes.length > 0 && (
        <details className="ob-hint" open={needNotes.length < 3}>
          <summary>{t('{n} 份材料需要留意', { n: needNotes.length })}</summary>
          {needNotes.map((f, i) => (
            <p key={i}>
              {f.name} · {f.reading.note && readingNote(f.reading.note)}
            </p>
          ))}
        </details>
      )}
      {hasConflict && (
        <div className="ob-conflicts" tabIndex={-1}>
          {keys
            .filter((key) => conflicts[key])
            .map((key) => (
              <div key={key} className={choices[key] ? 'ob-done' : ''}>
                <strong>
                  {choices[key] ? <Check size={18} /> : <TriangleAlert size={18} />}
                  {t('{field}有不同记录', { field: t(fieldTitles[key]) })}
                </strong>
                {conflicts[key]?.map((o, i) => (
                  <label key={i}>
                    <input
                      type="radio"
                      name={'choice-' + key}
                      checked={choices[key]?.value === o.value}
                      onChange={() => choose(key, o)}
                    />
                    <span>
                      {displayValue(key, o.value)}
                      <small>
                        {o.source?.file || t('已有档案')}
                        {o.source?.excerpt ? ' · ' + o.source.excerpt : ''}
                      </small>
                    </span>
                  </label>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    choose(key, { value: '' })
                    edit(key)
                  }}
                >
                  {t('手动修改或留空')}
                </button>
                {choices[key] && !conflicts[key]?.some((o) => o.value === choices[key]?.value) && (
                  <small>
                    {t('手动填写 ·')} {displayValue(key, choices[key]?.value ?? '') || t('留空')}
                  </small>
                )}
              </div>
            ))}
        </div>
      )}
      <div className="ob-spread ob-name">
        <strong>{v.name || t('个人资料')}</strong>
        <button type="button" onClick={() => setEditing(!editing)}>
          <PencilLine size={16} />
          {editing ? t('查看摘要') : t('编辑档案')}
        </button>
      </div>
      {editing ? (
        <div className="ob-editing">
          {sections.map(([heading, items], index) => (
            <div key={heading}>
              <h3>
                {t(heading)}
                {!index && <small>{t('仅姓名必填')}</small>}
              </h3>
              {index === 1 && (
                <p className="ob-grade-hint">
                  {t('字母等级和荣誉等级按成绩单或学位证填写。只有数字均分时可留空。')}
                </p>
              )}
              <div className="ob-grid">
                {items.map((key) => {
                  const options = classification(key)
                  const rule = ranges[key]
                  const attr = {
                    id: 'ob-' + key,
                    placeholder: t(hint[key] || '选填'),
                    value: v[key] ?? '',
                    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                      const value = e.target.value
                      choose(key, { value })
                      if (components.includes(key)) {
                        const min = lowest({ ...v, [key]: value })
                        if (min != null && Number.isFinite(min))
                          choose('ielts_min', { value: String(min), derived: true })
                      }
                    },
                  }
                  return (
                    <div key={key} className={index === 3 ? 'ob-long' : ''}>
                      <label htmlFor={attr.id}>{t(fieldTitles[key])}</label>
                      {options ? (
                        <span className="ob-select">
                          <select
                            id={attr.id}
                            value={attr.value}
                            onChange={(e) => choose(key, { value: e.target.value })}
                          >
                            <option value="">{t('未列明')}</option>
                            {Object.entries(options).map(([value, label]) => (
                              <option key={value} value={value}>
                                {t(label)}
                              </option>
                            ))}
                          </select>
                          <ChevronDown size={17} />
                        </span>
                      ) : index === 3 ? (
                        <textarea {...attr} rows={3} maxLength={20000} />
                      ) : (
                        <input
                          {...attr}
                          required={key === 'name'}
                          type={rule ? 'number' : key === 'email' ? 'email' : 'text'}
                          min={rule?.[0]}
                          max={rule?.[1]}
                          step={rule?.[2]}
                          maxLength={250}
                        />
                      )}
                      {sources[key] && (
                        <details>
                          <summary title={sources[key]?.file}>{sources[key]?.file}</summary>
                          <p>{sources[key]?.excerpt}</p>
                        </details>
                      )}
                    </div>
                  )
                })}
                {index === 1 && (
                  <label>
                    {t('全英文授课')}
                    <span className="ob-select">
                      <select
                        value={english === null ? '' : String(english)}
                        onChange={(e) => setEnglish(!e.target.value ? null : e.target.value === 'true')}
                      >
                        <option value="">{t('待确认')}</option>
                        <option value="true">{t('是')}</option>
                        <option value="false">{t('否')}</option>
                      </select>
                      <ChevronDown size={17} />
                    </span>
                  </label>
                )}
                {index === 2 && (
                  <label>
                    {t('预算币种')}
                    <span className="ob-select">
                      <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                        {[
                          ...new Set(['HKD', 'SGD', 'CNY', 'USD', 'GBP', 'AUD', 'EUR', 'CAD', currency]),
                        ].map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                      <ChevronDown size={17} />
                    </span>
                  </label>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          {rows
            .filter((row, i) => i < 4 || row[3])
            .map(([Icon, title, group, display]) => {
              const linked = group.filter((key) => sources[key])
              const key = group[0]
              return (
                <div className="ob-row-wrap" key={title}>
                  <button
                    type="button"
                    className="ob-row"
                    onClick={() =>
                      linked.length ? setOpened(opened === key ? undefined : key) : edit(key)
                    }
                  >
                    <Icon size={19} />
                    <b>{title}</b>
                    <span>{display || t('待补充')}</span>
                    {linked.length > 0 ? (
                      <small>
                        <FileText size={14} />
                        {sources[linked[0]]?.file}
                      </small>
                    ) : (
                      <small>{t('手动填写')}</small>
                    )}
                    <ChevronRight size={15} />
                  </button>
                  {opened === key && (
                    <div className="ob-source">
                      {linked.map((k) => (
                        <p key={k}>
                          {t(fieldTitles[k])} · {sources[k]?.file}
                          <br />
                          {sources[k]?.excerpt}
                        </p>
                      ))}
                      <button type="button" onClick={() => edit(key)}>
                        {t('编辑这一项')}
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
        </>
      )}
      <p className="ob-fine">
        <LockKeyhole size={16} />
        {t('确认后保存档案。')}
        {files.length > 0 ? t('原件留在本机，识别结果、文件名及字段来源会写入账号。') : ''}
        {t('之后可以随时修改。')}
      </p>
    </>
  )
}
