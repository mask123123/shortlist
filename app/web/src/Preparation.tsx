import { useEffect, useState } from 'react'
import { api, type Application, type Profile, type Program } from './client'
import { Dialog, LinkOut } from './ui'
import { isEnglish } from './i18n'

const text = (en: string, zh: string) => (isEnglish() ? en : zh)

export function StatementStarter({
  program,
  profile,
  insert,
}: {
  program: Program
  profile: Profile
  insert: (body: string) => void
}) {
  const [open, show] = useState(false)
  const [experience, setExperience] = useState(profile.research || profile.internships || '')
  const [goal, setGoal] = useState('')
  const [course, choose] = useState('')
  const source = program.evidence?.find((e) => e.field === 'courses' && e.url)
  const title = text('Start from profile', '从档案起草')
  const body = [
    experience.trim(),
    'I am applying to the ' +
      program.name +
      ' program at ' +
      program.school +
      '.' +
      (profile.major ? ' My undergraduate background is in ' + profile.major + '.' : ''),
    course && 'I am particularly interested in ' + course + '.',
    goal.trim(),
  ]
    .filter(Boolean)
    .join('\n\n')
  return (
    <>
      <button className="link" onClick={() => show(true)}>
        {title}
      </button>
      {open && (
        <Dialog title={title} onClose={() => show(false)}>
          <div className="practice-form">
            <p>
              {program.school} · {program.name}
            </p>
            <p>
              {text(
                'Local English template. Edit your own facts and check the school’s writing policy before use.',
                '本地英文模板。请用英文核对个人经历并遵守院校写作规定。',
              )}
            </p>
            <label>
              {text('Experience', '个人经历')}
              <textarea rows={4} value={experience} onChange={(e) => setExperience(e.target.value)} />
            </label>
            {source && program.courses.length > 0 && (
              <>
                <LinkOut href={source.url}>{text('Verify the courses', '核对课程来源')}</LinkOut>
                <label>
                  {text('Course of interest', '感兴趣的课程')}
                  <select value={course} onChange={(e) => choose(e.target.value)}>
                    <option value="">{text('Skip', '跳过')}</option>
                    {program.courses.map((item, i) => (
                      <option key={i}>{typeof item === 'string' ? item : item.name}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label>
              {text('Motivation and plans', '申请动机与职业目标')}
              <textarea rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} />
            </label>
            <button className="primary wide" onClick={() => insert(body)}>
              {text('Insert editable draft', '插入可编辑初稿')}
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}

type Essay = { id: number; title: string; type: string; content: string; version: number }
export function ReviewForm({
  program,
  profile,
  application,
  close,
}: {
  program: Program
  profile: Profile
  application: Application
  close: () => void
}) {
  const [essays, set] = useState<Essay[]>()
  const [failed, fail] = useState(false)
  const [choice, choose] = useState('')
  const [review, confirm] = useState(false)
  const [values, update] = useState<Record<string, string>>({
    name: profile.name || '',
    email: profile.email || '',
    university: profile.university || '',
    major: profile.major || '',
    intake: profile.intake || '',
  })
  useEffect(() => {
    let active = true
    api<Essay[]>('/essays?application_id=' + application.id)
      .then((rows) => {
        if (!active) return
        const statements = rows.filter((r) => ['PS', 'SOP'].includes(r.type) && r.content.trim())
        set(statements)
        if (statements.length) choose(String(statements[0].id))
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [application.id])
  const essay = essays?.find((row) => String(row.id) === choice)
  const labels: Record<string, string> = {
    name: text('Name', '姓名'),
    email: text('Email', '邮箱'),
    university: text('University', '本科院校'),
    major: text('Major', '专业'),
    intake: text('Intake', '申请季'),
  }
  const missing = Object.keys(values)
    .filter((k) => !values[k].trim())
    .map((k) => labels[k])
  if (!essay) missing.push('PS / SOP')
  if (!application.documents.length) missing.push(text('Linked documents', '关联材料'))
  return (
    <Dialog
      title={review ? text('Demo review', '演示核对') : text('Demo prefill', '演示预填')}
      onClose={close}
    >
      <div className="practice-form">
        <strong>
          {program.school} · {program.name}
        </strong>
        <p>
          {text(
            'Practice only. Changes stay in this dialog. Nothing is sent to a university.',
            '仅供演示，修改只在本窗口有效，不向院校发送任何信息。',
          )}
        </p>
        {Object.keys(values).map((k) => (
          <label key={k}>
            {labels[k]}
            <input
              readOnly={review}
              value={values[k]}
              onChange={(e) => update({ ...values, [k]: e.target.value })}
            />
          </label>
        ))}
        <label>
          PS / SOP
          <select disabled={review} value={choice} onChange={(e) => choose(e.target.value)}>
            <option value="">{text('No statement selected', '未选择文书')}</option>
            {essays?.map((row) => (
              <option key={row.id} value={row.id}>
                {row.title} · v{row.version}
              </option>
            ))}
          </select>
        </label>
        {failed && (
          <p role="alert">
            {text('Unable to load saved drafts. Reopen to retry.', '文书加载失败，请重新打开。')}
          </p>
        )}
        {essay && <textarea aria-label="PS / SOP" readOnly rows={6} value={essay.content} />}
        <p>
          {text('Linked documents', '关联材料')} ·{' '}
          {application.documents.map((d) => d.name).join(', ') || '—'}
        </p>
        {review && (
          <p role="status">
            {missing.length
              ? text('Missing · ', '缺项 · ') + missing.join(', ')
              : text('Demo checklist complete. Nothing submitted.', '演示项已齐，尚未递交。')}
          </p>
        )}
        <button className="primary wide" disabled={!essays && !failed} onClick={() => confirm(!review)}>
          {review ? text('Back to edits', '返回修改') : text('Review form', '核对表单')}
        </button>
      </div>
    </Dialog>
  )
}
