'use client'
import { t as tr, locale, isEnglish } from './i18n'
import { useState, useEffect } from 'react'
import {
  BookOpen,
  Check,
  CircleHelp,
  Compass,
  Feather,
  History,
  Layers3,
  ListChecks,
  Mic,
  ShieldCheck,
  Sparkles,
  TextQuote,
  WandSparkles,
} from 'lucide-react'
import { api, message } from './client'
import { Banner, Action, Dialog, Empty, type Shared } from './ui'
import './coaching.css'
import { AskButton, PersonalSettings, standalone } from './PersonalModel'
const assistants = { writer: '文书助手', interview: '面试助手', planner: '申请助手' }
type Assistant = keyof typeof assistants
const icons = {
  structure: Layers3,
  concise: Feather,
  followup: Mic,
  evidence: TextQuote,
  fit: Compass,
  planning: ListChecks,
}
type Skill = {
  id: string
  name: string
  description: string
  price: number
  sample: string
  unlocked: boolean
  assistants: Assistant[]
  installed: Assistant[]
  enabled: Assistant[]
}
type Provider = { id: string; label: string; available: boolean; model: string }
type Hub = {
  provider: string
  model_enabled: boolean
  providers: Provider[]
  balance: number
  skills: Skill[]
  ledger: { id: number; skill_id: string; amount: number; balance: number; created_at: string }[]
  logs: {
    id: number
    skill_id: string
    assistant: Assistant
    provider: string
    trial: boolean
    status: string
    created_at: string
  }[]
}
type Review = {
  skill_id: string
  provider: string
  trial: boolean
  feedback: string[]
  questions: string[]
  runtime?: { model: string; latency_ms: number; tokens_per_sec: number | null }
  model_output: string | null
}
function useHub() {
  const [state, update] = useState<Hub>(),
    [error, fail] = useState(''),
    [rev, reload] = useState(0)
  useEffect(() => {
    let active = true
    api<Hub>('/coaching')
      .then((r) => {
        if (active) {
          update(r)
          fail('')
        }
      })
      .catch((e) => {
        if (active) fail(message(e))
      })
    return () => {
      active = false
    }
  }, [rev])
  return { state, update, refresh: () => reload((n) => n + 1), error }
}
export function NebiusSettings({ notify }: Pick<Shared, 'notify'>) {
  const { state, update, error } = useHub()
  const model = state?.providers.find((p) => p.id === 'nebius')
  const enabled = state?.provider === 'nebius' && state.model_enabled
  const en = isEnglish()
  return (
    <div className="row between wrap language-settings">
      <div>
        <h2>Nebius Token Factory</h2>
        <p>
          {error || (model?.available ? model.model : !state ? tr('正在读取…') : tr('管理员尚未配置'))}
        </p>
        <p>
          {en
            ? 'AI & skills asks before sending rule feedback. Drafts stay private.'
            : '「AI 与技能」每次发送规则建议前会请求授权，文书原文不外发。'}
        </p>
      </div>
      <Action
        className="secondary"
        disabled={!model?.available && !enabled}
        notify={notify}
        run={async () =>
          update(
            await api<Hub>('/coaching/settings', 'PATCH', {
              provider: enabled ? 'rules' : 'nebius',
              model_enabled: !enabled,
            }),
          )
        }
      >
        {enabled ? (en ? 'Disable Nebius' : '停用 Nebius') : en ? 'Enable Nebius' : '启用 Nebius'}
      </Action>
    </div>
  )
}

function Feedback({ result }: { result: Review }) {
  return (
    <section className="coaching-result" aria-live="polite">
      <h3>
        <WandSparkles size={19} />
        {result.trial ? tr('试用反馈') : tr('检查建议')}
      </h3>
      <ul>
        {result.feedback.map((v, i) => (
          <li key={i}>{tr(v)}</li>
        ))}
      </ul>
      <h3>
        <CircleHelp size={18} />
        {tr('可以继续想一想')}{' '}
      </h3>
      {result.questions.map((q, i) => (
        <p key={i}>{tr(q)}</p>
      ))}
      {result.model_output && (
        <>
          <h3>{tr('模型补充')}</h3>
          {result.runtime && (
            <small>
              {result.provider === 'nebius' && 'Nebius · '}
              {result.runtime.model} · {result.runtime.latency_ms} ms
              {result.runtime.tokens_per_sec != null && ' · ' + result.runtime.tokens_per_sec + ' tok/s'}
            </small>
          )}
          <p style={{ whiteSpace: 'pre-wrap' }}>{result.model_output}</p>
        </>
      )}
    </section>
  )
}
const change = (id: string, action: string, assistant?: Assistant) =>
  api<Hub>('/coaching/skills/' + id, 'POST', { action, assistant })
function CoachDialog({
  assistant,
  text,
  close,
}: {
  assistant: Assistant
  text: string
  close: () => void
}) {
  const { state, update, error, refresh } = useHub()
  const [selection, select] = useState(''),
    [problem, fail] = useState(''),
    [result, set] = useState<Review>(),
    [consent, allow] = useState(false)
  const skills = state?.skills.filter((s) => s.assistants.includes(assistant)) || []
  const skill =
    skills.find((s) => s.id === selection) ||
    skills.find((s) => s.enabled.includes(assistant)) ||
    skills.find((s) => s.unlocked) ||
    skills[0]
  const model = state?.providers.find((p) => p.id === state.provider)
  const enabled = skill?.enabled.includes(assistant)
  const over = text.length > 20000
  return (
    <Dialog title={tr(assistants[assistant])} onClose={close}>
      {error ? (
        <p role="alert">
          {error}{' '}
          <button className="link" onClick={refresh}>
            {tr('重试')}{' '}
          </button>
        </p>
      ) : !state || !skill ? (
        <p>{tr('正在读取技能…')}</p>
      ) : (
        <>
          <label>
            {tr('当前技能')}{' '}
            <select
              value={skill.id}
              onChange={(e) => {
                select(e.target.value)
                allow(false)
                set(undefined)
                fail('')
              }}
            >
              {skills.map((s) => (
                <option key={s.id} value={s.id}>
                  {tr(s.name)}
                  {s.unlocked ? '' : ' ' + tr('· 尚未解锁')}
                </option>
              ))}
            </select>
          </label>
          <p>{tr(skill.description)}</p>
          {!skill.unlocked ? (
            <p className="notice">{tr('请先保存正在编辑的内容，再到「AI 与技能」使用模拟点数解锁。')}</p>
          ) : !enabled ? (
            <Action
              run={async () => {
                fail('')
                update(
                  await change(
                    skill.id,
                    skill.installed.includes(assistant) ? 'enable' : 'install',
                    assistant,
                  ),
                )
              }}
              notify={fail}
              className="secondary"
            >
              {skill.installed.includes(assistant)
                ? tr('启用技能')
                : tr('安装到') + (isEnglish() ? ' ' : '') + tr(assistants[assistant])}
            </Action>
          ) : (
            <>
              <small>
                {tr('本次检查')} {text.length.toLocaleString(locale())}{' '}
                {tr('字符。内置规则在当前申请服务运行，运行记录不保存原文。')}{' '}
              </small>
              {state.model_enabled && model && model.id !== 'rules' && (
                <label className="row model-consent">
                  <input type="checkbox" checked={consent} onChange={(e) => allow(e.target.checked)} />
                  {tr('本次将规则建议与追问发送给')} {tr(model.label)}（{model.model}
                  {tr('）。不含原文，外部服务可能计费。')}{' '}
                </label>
              )}
              {over && <p className="warning">{tr('请将检查内容缩短至 2 万字符以内。')}</p>}
              <Action
                className="primary wide"
                disabled={over || !text.trim()}
                notify={fail}
                run={async () => {
                  fail('')
                  set(undefined)
                  allow(false)
                  set(
                    await api<Review>('/coaching/run', 'POST', {
                      language: locale(),
                      skill_id: skill.id,
                      assistant,
                      text,
                      use_model: consent,
                      consent,
                    }),
                  )
                }}
              >
                {consent ? tr('检查并获取模型建议') : tr('运行规则检查')}
              </Action>
              {!text.trim() && <p>{tr('请先填写要检查的内容。')}</p>}
            </>
          )}
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          {result?.skill_id === skill.id && <Feedback result={result} />}
        </>
      )}
    </Dialog>
  )
}
export function CoachButton({ assistant, text }: { assistant: Assistant; text: string }) {
  const [open, toggle] = useState(false)
  return (
    <>
      <button type="button" className="link" onClick={() => toggle(true)}>
        <Sparkles />
        {tr(assistants[assistant])}
      </button>
      <AskButton purpose={assistant} seed={text} />
      {open && <CoachDialog assistant={assistant} text={text} close={() => toggle(false)} />}
    </>
  )
}
const examples = [
  {
    title: '把兴趣落到一个问题上',
    type: '商业分析 · PS 开头',
    excerpt:
      'The average delivery time fell, but our customers kept calling. I grouped the complaints by district and found that a small number of routes still missed the promised window. I wanted to understand which choices in our dispatch model made those delays so persistent.',
    why: '先写指标和反馈的矛盾，再交代自己做过的分析。结尾的问题给后文的方法训练留出空间。',
    prompt: '当时哪一项结果和你的预期不一致？你亲自做了什么来检查它？',
  },
  {
    title: '解释一次技术选择',
    type: '计算机科学 · SOP 经历段',
    excerpt:
      'I kept a simple keyword baseline in our retrieval experiment. When the new encoder failed on product codes, that baseline gave me a way to isolate the failure. I split the evaluation set by query type and reported the trade-off to the team.',
    why: '交代基线的用途，避免堆叠模型名称。把实验结论限定在亲自验证过的范围内。',
    prompt: '你保留了什么对照？它揭示了什么问题？谁根据这些证据做了决定？',
  },
  {
    title: '让职业目标具体可查',
    type: '金融 · PS 结尾',
    excerpt:
      'After graduation, I hope to join a credit risk team that works with small businesses. I want to learn how to test whether seasonal cash flows are being mistaken for financial distress, then explain those findings to the people reviewing each loan.',
    why: '岗位、待解决的问题和成果的使用者都清楚。可在上文用已核实的课程解释能力缺口。',
    prompt: '你想为谁解决什么问题？哪门已核实的课程能帮助你训练这种能力？',
  },
]
const local = (d: string) =>
  new Date(d).toLocaleString(locale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export default function Coaching({ notify, go }: Shared) {
  const { state, update, refresh, error } = useHub()
  const [tab, view] = useState('技能库'),
    [which, choose] = useState(''),
    [modal, pick] = useState<{ id: string; trial: boolean }>(),
    [result, set] = useState<Review>(),
    [problem, fail] = useState('')
  if (!state)
    return (
      <section className="center">
        <Banner title={tr('AI 与技能')} />
        {error ? (
          <p>
            {error}{' '}
            <button className="link" onClick={refresh}>
              {tr('重试')}{' '}
            </button>
          </p>
        ) : (
          <p>{tr('正在读取…')}</p>
        )}
      </section>
    )
  const skill = state.skills.find((s) => s.id === modal?.id)
  const modelLabel = (id: string) => tr(state.providers.find((p) => p.id === id)?.label || id)
  const skillName = (id: string) => tr(state.skills.find((s) => s.id === id)?.name || id)
  const close = () => {
    if (result) refresh()
    pick(undefined)
    set(undefined)
    fail('')
  }
  return (
    <section className="center hub">
      <Banner title={tr('AI 与技能')} sub={tr('为每个申请环节选择合适的助手。')} />
      <div className="row wrap between">
        <div className="seg">
          {['技能库', '文书示例', '模型设置', '用量与账本'].map((t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => view(t)}>
              {tr(t)}
            </button>
          ))}
        </div>
        <button className="link" onClick={() => view('用量与账本')}>
          <Sparkles />
          {state.balance} {tr('模拟点')}{' '}
        </button>
      </div>
      {tab === '技能库' ? (
        <>
          <div className="row between wrap">
            <div className="row wrap filters">
              {[['', tr('全部')], ...Object.entries(assistants)].map(([id, v]) => (
                <button
                  className="skill-filter"
                  key={id}
                  aria-pressed={which === id}
                  onClick={() => choose(id)}
                >
                  {tr(v)}
                </button>
              ))}
            </div>
            <small>{tr('内测试用与解锁不会产生真实费用')}</small>
          </div>
          <div className="cards skill-cards">
            {state.skills
              .filter((s) => !which || s.assistants.includes(which as Assistant))
              .map((s) => {
                const Icon = icons[s.id as keyof typeof icons] || Sparkles
                return (
                  <article className="card" key={s.id}>
                    <div className="row">
                      <i className={'skill-icon ' + s.id}>
                        <Icon />
                      </i>
                      <div className="grow">
                        <h3>{tr(s.name)}</h3>
                        <small>
                          {s.price
                            ? s.unlocked
                              ? tr('已解锁')
                              : s.price + ' ' + tr('模拟点')
                            : tr('免费')}{' '}
                          {tr('· 内置规则')}{' '}
                        </small>
                      </div>
                      <button className="link" onClick={() => pick({ id: s.id, trial: true })}>
                        {tr('试用')}{' '}
                      </button>
                    </div>
                    <p>{tr(s.description)}</p>
                    <div className="skill-links">
                      {s.unlocked ? (
                        s.assistants
                          .filter((id) => !which || id === which)
                          .map((id) => {
                            const installed = s.installed.includes(id),
                              enabled = s.enabled.includes(id)
                            return (
                              <div className="row between" key={id}>
                                <span>{tr(assistants[id])}</span>
                                <div className="row">
                                  {installed && (
                                    <Action
                                      notify={notify}
                                      className="link"
                                      run={async () => update(await change(s.id, 'uninstall', id))}
                                    >
                                      {tr('移除')}{' '}
                                    </Action>
                                  )}
                                  <Action
                                    notify={notify}
                                    className={'link ' + (enabled ? 'pass' : '')}
                                    run={async () => {
                                      update(
                                        await change(
                                          s.id,
                                          installed ? (enabled ? 'disable' : 'enable') : 'install',
                                          id,
                                        ),
                                      )
                                      notify(
                                        [
                                          tr(assistants[id]),
                                          enabled ? tr('已停用') : tr('已启用'),
                                          tr(s.name),
                                        ].join(isEnglish() ? ' ' : ''),
                                      )
                                    }}
                                  >
                                    {enabled && <Check />}
                                    {installed ? (enabled ? tr('停用') : tr('启用')) : tr('安装')}
                                  </Action>
                                </div>
                              </div>
                            )
                          })
                      ) : (
                        <div className="row between wrap">
                          <small>
                            {s.assistants
                              .map((id) =>
                                isEnglish() ? tr(assistants[id]) : assistants[id].slice(0, 2),
                              )
                              .join(' / ')}
                          </small>
                          <button className="link" onClick={() => pick({ id: s.id, trial: false })}>
                            {tr('模拟解锁')}{' '}
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                )
              })}
          </div>
        </>
      ) : tab === '文书示例' ? (
        <>
          <p className="notice">
            {tr(
              '以下为原创教学片段，人物与经历均为虚构。可以提取问题到自己的知识库，不要把示例当成个人经历。',
            )}{' '}
          </p>
          {examples.map((item) => (
            <article className="card lesson" key={item.title}>
              <small>{tr(item.type)}</small>
              <h2>
                <BookOpen size={22} />
                {tr(item.title)}
              </h2>
              <blockquote lang="en">{item.excerpt}</blockquote>
              <p>{tr(item.why)}</p>
              <div className="row wrap between">
                <strong>{tr(item.prompt)}</strong>
                <Action
                  className="link"
                  notify={notify}
                  run={async () => {
                    await api('/memories', 'POST', {
                      title: tr('写作练习 ·') + ' ' + tr(item.title),
                      content: tr(item.prompt),
                      category: 'writing',
                    })
                    notify(tr('提问已保存到知识库'))
                  }}
                >
                  {tr('保存提问')}{' '}
                </Action>
              </div>
            </article>
          ))}
          <button className="secondary" onClick={() => go('writer')}>
            {tr('前往文书工作台')}{' '}
          </button>
        </>
      ) : tab === '模型设置' ? (
        <>
          {standalone() ? (
            <PersonalSettings />
          ) : (
            <>
              <h2>{tr('辅助建议')}</h2>
              <p>
                {tr(
                  '默认用内置规则。启用模型后，每次检查仍需手动勾选授权。仅发送规则建议和待追问项，原文不会发给模型。',
                )}{' '}
              </p>
              {state.providers
                .filter((p) => p.id !== 'ollama' || p.available)
                .map((p) => (
                  <div className="list-entry row between" key={p.id}>
                    <div>
                      <strong>{tr(p.label)}</strong>
                      <small>
                        {p.id === 'rules'
                          ? tr('不连接模型服务')
                          : p.available
                            ? p.model
                            : tr('管理员尚未配置')}
                      </small>
                    </div>
                    <Action
                      className="secondary"
                      disabled={!p.available || state.provider === p.id}
                      notify={notify}
                      run={async () =>
                        update(
                          await api<Hub>('/coaching/settings', 'PATCH', {
                            provider: p.id,
                            model_enabled: p.id !== 'rules',
                          }),
                        )
                      }
                    >
                      {state.provider === p.id ? tr('当前使用') : tr('选择')}
                    </Action>
                  </div>
                ))}
              <p className="hint">
                <ShieldCheck size={15} /> {tr('外部模型可能另行计费。试用只使用内置规则和示例。')}{' '}
              </p>
            </>
          )}
        </>
      ) : (
        <>
          <h2>
            {tr('模拟账本 · 余额')} {state.balance} {tr('点')}
          </h2>
          <p>{tr('内测初始赠送 100 模拟点。仅用于体验解锁流程，无须支付。')}</p>
          {state.ledger.map((row) => (
            <div key={row.id} className="list-entry row">
              <div className="grow">
                <strong>
                  {row.skill_id === 'personal' ? tr('自选模型问答') : skillName(row.skill_id)}
                </strong>
                <small>
                  {local(row.created_at)} {tr('· 余额')} {row.balance}
                </small>
              </div>
              <b>
                {row.amount} {tr('点')}
              </b>
            </div>
          ))}
          {!state.ledger.length && <p>{tr('尚无模拟扣点记录')}</p>}
          <h2>
            <History />
            {tr('最近运行记录')} <small>{state.logs.length}</small>
          </h2>
          <p>
            {tr('最多显示最近 100 次检查，包含')}{' '}
            {state.logs.filter((x) => x.provider !== 'rules').length} {tr('次模型调用。')}{' '}
          </p>
          {!state.logs.length && (
            <Empty title={tr('还没有使用记录')}>
              <button className="link" onClick={() => view('技能库')}>
                {tr('浏览技能')}{' '}
              </button>
            </Empty>
          )}
          {state.logs.map((row) => (
            <div key={row.id} className="list-entry row">
              <div className="grow">
                <strong>
                  {skillName(row.skill_id)}
                  {row.trial ? ' ' + tr('· 样例试用') : ''}
                </strong>
                <small>
                  {tr(assistants[row.assistant] || '') || tr('选校助手')} ·{' '}
                  {row.provider === 'personal' ? tr('自有 API Key') : modelLabel(row.provider)} ·{' '}
                  {local(row.created_at)}
                </small>
              </div>
              <span className={row.status === 'success' ? 'pass' : 'warning'}>
                {row.status === 'success' ? tr('完成') : tr('失败')}
              </span>
            </div>
          ))}
        </>
      )}
      {modal && skill && (
        <Dialog title={tr(skill.name)} onClose={close}>
          {modal.trial ? (
            <>
              <small>{tr('内置样例 · 免费试用')}</small>
              <p>{tr(skill.sample)}</p>
              {result ? (
                <Feedback result={result} />
              ) : (
                <Action
                  className="primary wide"
                  notify={fail}
                  run={async () =>
                    set(
                      await api<Review>('/coaching/run', 'POST', {
                        language: locale(),
                        assistant: skill.assistants[0],
                        skill_id: skill.id,
                        trial: true,
                      }),
                    )
                  }
                >
                  {tr('用样例试一试')}{' '}
                </Action>
              )}
            </>
          ) : (
            <>
              <p>
                {tr('解锁将扣除')} {skill.price} {tr('模拟点，剩余')} {state.balance - skill.price}{' '}
                {tr('点。不会产生真实扣费。解锁后还需要安装到相应助手。')}{' '}
              </p>
              <Action
                className="primary wide"
                notify={fail}
                disabled={state.balance < skill.price}
                run={async () => {
                  update(await change(skill.id, 'unlock'))
                  close()
                  notify(tr('已解锁，可安装到助手'))
                }}
              >
                {tr('确认模拟解锁')}{' '}
              </Action>
            </>
          )}
          {problem && <p role="alert">{problem}</p>}
          <button className="link wide" onClick={close}>
            {tr('返回技能库')}{' '}
          </button>
        </Dialog>
      )}
    </section>
  )
}
