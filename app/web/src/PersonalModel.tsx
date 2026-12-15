'use client'
import { t as tr } from './i18n'

import { useEffect, useState } from 'react'
import { KeyRound, ArrowUp, ShieldCheck } from 'lucide-react'
import { api } from './client'
import { Dialog } from './ui'
import './personal-model.css'

type Slot = { slot: number; service: string; models: string[] }
type Picked = { slot: number; model: string }
type Access = {
  configured: boolean
  remembered?: boolean
  can_remember: boolean
  model?: string
  service?: string
  configuration?: string
  services: Record<string, string>
  slots?: Slot[] | null
  active_slot?: number | null
}
type Mode = 'writer' | 'interview' | 'planner' | 'explore' | 'general'
const route = '/coaching/personal'
const actions = {
  select: ['POST', '/select', '已启用所选模型。尚未发送内容。'],
  disconnect: ['POST', '/disconnect', '已从本次登录断开，预设密钥组仍保留在本机钥匙串中。'],
  save: ['PUT', '', '已保存个人配置。尚未发送内容。'],
  unlock: ['POST', '/unlock', '已解锁个人配置。尚未发送内容。'],
  remove: ['DELETE', '', '已移除手动填写的个人密钥。预设密钥组不受影响。'],
} as const
type Action = keyof typeof actions

// Display only the destination host. Never show a URL path, query or embedded credentials.
function host(value: Access, service?: string) {
  const raw = service && (value.services[service] || service)
  if (!raw) return ''
  try {
    const url = new URL(raw.includes('://') ? raw : 'https://' + raw)
    return url.protocol === 'https:' && url.hostname.includes('.') && !url.username && !url.password
      ? url.host
      : ''
  } catch {
    return ''
  }
}
function currentHost(value: Access) {
  // The current session may still use an older installation of the same slot.
  return host(value, value.service)
}
function problem(e: unknown, action: Action | 'load' | 'ask') {
  const status = (e as { status?: number })?.status
  if (action === 'ask') {
    if (status === 409) return tr('模型配置已变化。请先复制当前文字，再重新打开对话框核对。')
    return tr('未取得模型回复。请核对授权、模型及网络。系统不会自动重发。')
  }
  if (action === 'load') return tr('无法读取本机的模型设置，请重新打开。')
  if (action === 'unlock' && status === 404) return tr('当前账号的钥匙串里没有已保存的个人配置。')
  if (action === 'select') return tr('未能启用所选模型。请检查本机预设和钥匙串授权，或重新选择。')
  if (status === 422) return tr('配置格式有误，请核对模型服务、模型 ID 和 API Key。')
  return tr('本机配置未更新。请检查登录状态和钥匙串授权后重试。')
}
function useAccess(reset?: () => void) {
  const [value, set] = useState<Access>()
  const [error, fail] = useState('')
  const [feedback, tell] = useState('')
  const [pending, begin] = useState<Action>()
  const [chosen, choose] = useState<Picked>()
  useEffect(() => {
    let active = true
    api<Access>(route)
      .then((x) => {
        if (active) set(x)
      })
      .catch((e) => {
        if (active) fail(problem(e, 'load'))
      })
    return () => {
      active = false
    }
  }, [])
  function clear() {
    reset?.()
    fail('')
    tell('')
  }
  function pick(next?: Picked) {
    clear()
    choose(next)
  }
  async function change(action: Action, body?: unknown) {
    if (pending) return
    clear()
    begin(action)
    const [method, path, feedback] = actions[action]
    try {
      const next = await api<Access>(route + path, method, body)
      set(next)
      choose(undefined)
      tell(tr(feedback))
    } catch (e) {
      fail(problem(e, action))
    } finally {
      begin(undefined)
    }
  }
  const slots = value?.slots ?? []
  const active = value?.configured && value.active_slot != null ? value.active_slot : null
  const slot =
    slots.find((s) => s.slot === (chosen?.slot ?? active)) || (!value?.configured ? slots[0] : undefined)
  const installed = slot && value?.model && slot.slot === active && slot.models.includes(value.model)
  const model = chosen?.model ?? (installed ? value.model : slot?.models[0]) ?? ''
  const changed =
    !!value &&
    !!slot &&
    (slot.slot !== active || model !== value.model || host(value, slot.service) !== currentHost(value))
  return { value, slots, active, slot, model, chosen, changed, pick, change, pending, error, feedback }
}
type Controller = ReturnType<typeof useAccess>
export function standalone() {
  return typeof window !== 'undefined' && !!(window as any).shortlist?.showLocalInvite
}

function ModelPicker({ control, locked = false }: { control: Controller; locked?: boolean }) {
  const { value, slots, active, slot, model, chosen, changed, pick, change, pending, error, feedback } =
    control
  if (!value) return error ? <p role="alert">{error}</p> : <p role="status">{tr('读取本机设置…')}</p>
  const busy = locked || !!pending
  const target = host(value, slot?.service)
  const endpoint = currentHost(value)
  return (
    <>
      {value.configured && (
        <div className="personal-current">
          <div>
            <small>
              {active != null
                ? tr('正在使用预设密钥组') + ' ' + active
                : value.remembered
                  ? tr('个人密钥 · 已存入本机钥匙串')
                  : tr('个人密钥 · 仅本次登录有效')}
            </small>
            <strong>
              {active === null && value.service + ' · '}
              {value.model}
            </strong>
            <small>{endpoint || tr('无法确认服务域名')}</small>
          </div>
          {active != null && (
            <button
              className="link"
              type="button"
              disabled={busy}
              onClick={() => void change('disconnect', {})}
            >
              {tr('断开预设密钥组')}{' '}
            </button>
          )}
        </div>
      )}
      {!!slots.length && (
        <div className="personal-presets">
          <div className="pair">
            <label>
              {tr('预设密钥组')}{' '}
              <select
                aria-label={tr('预设密钥组')}
                value={slot?.slot ?? ''}
                disabled={busy}
                onChange={(e) => {
                  const next = slots.find((s) => String(s.slot) === e.target.value)
                  pick(next ? { slot: next.slot, model: next.models[0] || '' } : undefined)
                }}
              >
                {value.configured && (active === null || !slots.some((s) => s.slot === active)) && (
                  <option value="">{tr('继续使用当前配置')}</option>
                )}
                {slots.map((s) => (
                  <option key={s.slot} value={s.slot}>
                    {tr('组')} {s.slot} · {s.service}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr('预设模型')}{' '}
              <select
                aria-label={tr('预设模型')}
                value={model}
                disabled={busy || !slot?.models.length}
                onChange={(e) => slot && pick({ slot: slot.slot, model: e.target.value })}
              >
                {!slot?.models.length && (
                  <option value="">{slot ? tr('暂无可用模型') : tr('请先选择密钥组')}</option>
                )}
                {slot?.models.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="model-controls">
            <button
              type="button"
              className={changed ? 'primary' : 'secondary'}
              disabled={busy || !changed || !target || !slot?.models.includes(model)}
              onClick={() => slot && void change('select', { slot: slot.slot, model })}
            >
              {tr('启用所选模型')}{' '}
            </button>
            {chosen && changed && value.configured && (
              <button type="button" className="link" disabled={busy} onClick={() => pick()}>
                {tr('取消切换')}{' '}
              </button>
            )}
          </div>
          <small>
            {slot &&
              changed &&
              (target ? tr('所选服务域名为') + ' ' + target + '。' : tr('无法确认服务域名。'))}
            {tr('启用时才读取本机密钥。确认发送后服务商可能收费。')}{' '}
          </small>
        </div>
      )}
      {pending && <small role="status">{tr('正在更新本机配置…')}</small>}
      {error && <p role="alert">{error}</p>}
      {feedback && <small role="status">{feedback}</small>}
    </>
  )
}

export function PersonalSettings() {
  const control = useAccess()
  const { value, change, pending, active } = control
  const [choice, choose] = useState('')
  const busy = !!pending
  const service =
    choice || (active === null && value?.service) || Object.keys(value?.services ?? {})[0] || ''
  const personal = !!value?.configured && active === null
  return (
    <section className="personal-model">
      <ModelPicker control={control} />
      {value && (
        <form
          key={active ?? 'personal'}
          onSubmit={(e) => {
            e.preventDefault()
            if (busy || !host(value, service)) return
            const form = e.currentTarget
            const values = new FormData(form)
            const model = String(values.get('model')).trim()
            const api_key = String(values.get('key')).trim()
            form.reset()
            void change('save', { service, model, api_key, remember: values.has('remember') })
          }}
        >
          <h2>
            <KeyRound size={19} /> {tr('使用自己的 API Key')}{' '}
          </h2>
          <div className="pair">
            <label>
              {tr('模型服务')}{' '}
              <select
                aria-label={tr('模型服务')}
                value={service}
                disabled={busy}
                onChange={(e) => choose(e.target.value)}
              >
                {Object.keys(value.services).map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              {tr('模型 ID')}{' '}
              <input
                key={service}
                disabled={busy}
                name="model"
                required
                autoComplete="off"
                maxLength={120}
                placeholder={tr('填写服务商提供的模型 ID')}
              />
            </label>
          </div>
          <small>{host(value, service) || tr('无法确认服务域名')}</small>
          <label>
            API Key
            <input
              key={service}
              disabled={busy}
              name="key"
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={600}
              required
              placeholder={tr('仅在本机输入')}
            />
          </label>
          {value.can_remember && (
            <label className="model-check">
              <input disabled={busy} type="checkbox" name="remember" />
              {tr('保存在本机钥匙串，下次手动解锁')}{' '}
            </label>
          )}
          <div className="model-controls">
            <button disabled={busy || !host(value, service)} type="submit" className="primary">
              {personal ? tr('替换配置') : tr('保存配置')}
            </button>
            {value.can_remember && !personal && (
              <button
                disabled={busy}
                type="button"
                className="secondary"
                onClick={() => void change('unlock')}
              >
                {tr('从钥匙串解锁')}{' '}
              </button>
            )}
            {(personal || value.can_remember) && (
              <button
                disabled={busy}
                type="button"
                className="link danger"
                onClick={() => {
                  if (confirm(tr('移除手动填写的个人密钥及其本机钥匙串记录？预设密钥组会保留。')))
                    void change('remove')
                }}
              >
                {tr('移除个人密钥')}{' '}
              </button>
            )}
          </div>
          <small>
            <ShieldCheck size={15} />{' '}
            {tr(
              '保存或解锁后会使用个人配置。每次在「询问模型」中确认发送时，服务商可能收费。断开预设只对本次登录生效。',
            )}{' '}
          </small>
        </form>
      )}
    </section>
  )
}

function Ask({ purpose, seed, close }: { purpose: Mode; seed: string; close: () => void }) {
  const [text, write] = useState(seed)
  const [sending, start] = useState(false)
  const [consent, agree] = useState(false)
  const [error, fail] = useState('')
  const [reply, setReply] = useState<{ answer: string; tokens: number | null }>()
  const control = useAccess(() => {
    agree(false)
    fail('')
    setReply(undefined)
  })
  const { value, pending, changed, slots, chosen } = control
  const endpoint = value && currentHost(value)
  const authorized = !!(
    value?.configured &&
    value.configuration &&
    endpoint &&
    !pending &&
    !sending &&
    !changed
  )
  const ready = authorized && consent && !!text.trim() && text.length <= 20000
  async function send() {
    if (!ready || !value?.configuration) return
    start(true)
    agree(false)
    fail('')
    setReply(undefined)
    try {
      setReply(
        await api(route + '/ask', 'POST', {
          text,
          purpose,
          configuration: value.configuration,
          consent: true,
        }),
      )
    } catch (e) {
      fail(problem(e, 'ask'))
    } finally {
      start(false)
    }
  }
  return (
    <Dialog title={tr('询问模型')} onClose={close}>
      <section className="personal-model">
        <ModelPicker control={control} locked={sending} />
        {!!value && (
          <>
            {!value.configured && !slots.length && (
              <p>{tr('请先在「AI 与技能」的「模型设置」中配置 API Key 或从钥匙串解锁。')}</p>
            )}
            <label>
              {tr('本次发送的内容')}{' '}
              <textarea
                disabled={sending}
                rows={7}
                value={text}
                onChange={(e) => {
                  write(e.target.value)
                  agree(false)
                }}
              />
            </label>
            <small>
              {text.length.toLocaleString()} {tr('/ 20,000 字符 · 可删去姓名、联系方式和敏感信息')}
            </small>
            {value.configured && (
              <>
                <label className="model-check">
                  <input
                    type="checkbox"
                    disabled={!authorized}
                    checked={consent}
                    onChange={(e) => agree(e.target.checked)}
                  />
                  <span>
                    {changed
                      ? chosen
                        ? tr('请先启用所选模型或取消切换，再确认发送。')
                        : tr('本机预设已更新，请先启用所选模型。')
                      : tr('同意将上框内容发送给') +
                        ' ' +
                        (endpoint || tr('域名未知')) +
                        tr('，可能产生费用')}
                  </span>
                </label>
                <button className="primary" disabled={!ready} onClick={send}>
                  <ArrowUp size={16} />
                  {sending ? tr('正在等待回复…') : tr('确认发送一次')}
                </button>
              </>
            )}
            {reply && (
              <div className="model-reply" role="status">
                <strong>
                  {tr('模型建议')}
                  {reply.tokens !== null ? ' · ' + reply.tokens + ' tokens' : ''}
                </strong>
                <p>{reply.answer}</p>
              </div>
            )}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </section>
    </Dialog>
  )
}
export function AskButton({ purpose, seed = '' }: { purpose: Mode; seed?: string }) {
  const [open, toggle] = useState(false)
  if (!standalone()) return null
  return (
    <>
      <button type="button" className="link" onClick={() => toggle(true)}>
        {tr('询问模型')}{' '}
      </button>
      {open && <Ask purpose={purpose} seed={seed} close={() => toggle(false)} />}
    </>
  )
}
