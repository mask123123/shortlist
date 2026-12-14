'use client'
import { t as tr } from './i18n'
import { CoachButton } from './Coaching'
import { useState } from 'react'
import { Mic, ChevronRight } from 'lucide-react'
import { school, programTitle, api } from './client'
import { Banner, Action, Shared, Mark } from './ui'
export { Writer, Memory } from './Editor'
export { InboxView, Automation } from './Mail'

export { Portal } from './Portal'

export function Interview(ctx: Shared) {
  const [slug, set] = useState(
    ctx.data.applications[0]?.slug || ctx.data.programs.find((p) => p.favorite)?.slug || 'hkust-msba',
  )
  const p = ctx.data.programs.find((p) => p.slug === slug)!
  const [index, next] = useState(0),
    [answer, write] = useState('')
  const questions = [
    'Why are you applying to ' + p.name + ' at ' + school(p) + '?',
    'What did you personally contribute to your most challenging project?',
    'How did you know that your approach worked?',
    'How will you use what you learn in your first role after graduation?',
  ]
  const hints = [
    tr('用一段真实经历引出你需要补足的能力，再联系项目的具体课程。'),
    tr('分清团队共同完成的成果和你负责的部分。'),
    tr('说清最初的目标、依据和验证结果。没有量化数据时不要编造数字。'),
    tr('说明具体岗位、需要处理的问题，以及项目如何帮助你。'),
  ]
  return (
    <section className="center">
      <Banner title={tr('面试中心')} sub={tr('英文逐题练习 · 中文复盘')} />
      <label className="block-label">
        {tr('练习项目')}{' '}
        <select
          value={slug}
          onChange={(e) => {
            if (!answer || confirm(tr('切换项目将清空本题的临时回答，确认切换？'))) {
              set(e.target.value)
              write('')
              next(0)
            }
          }}
        >
          {ctx.data.programs.map((x) => (
            <option key={x.slug} value={x.slug}>
              {school(x)} · {x.name}
            </option>
          ))}
        </select>
      </label>
      <div className="card">
        <div className="row">
          <Mark p={p} />
          <strong>{p.name}</strong>
        </div>
        <p>
          {tr('问题')} {index + 1} / {questions.length}
        </p>
        <h2>{questions[index]}</h2>
        <textarea
          aria-label={tr('面试回答')}
          rows={8}
          className="answer"
          value={answer}
          onChange={(e) => write(e.target.value)}
          placeholder={tr('用英文写下你的回答…')}
        />
        <CoachButton assistant="interview" text={answer} />
        <p className="hint">
          {tr('复盘提示 ·')} {hints[index]}
        </p>
        <div className="row between wrap">
          <Action
            notify={ctx.notify}
            disabled={!answer.trim()}
            run={async () => {
              await api('/essays', 'POST', {
                application_id: p.application_id,
                type: '面试笔记',
                title: programTitle(p) + ' ' + tr('· 面试练习') + ' ' + (index + 1),
                content: questions[index] + '\n\n' + answer,
              })
              ctx.notify(tr('已保存到文书工作室'))
            }}
            className="secondary"
          >
            {tr('保存到文书工作室')}{' '}
          </Action>
          <button
            className="primary"
            onClick={() => {
              if (!answer || confirm(tr('确认结束本题？请先保存需要保留的回答。'))) {
                write('')
                next((index + 1) % questions.length)
              }
            }}
          >
            {index === 3 ? tr('重新练习') : tr('下一题')}
            <ChevronRight />
          </button>
        </div>
      </div>
    </section>
  )
}
