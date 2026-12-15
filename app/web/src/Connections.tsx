'use client'
import { t as tr, locale, isEnglish } from './i18n'

import { useEffect, useState } from 'react'
import { Cable, Copy, RefreshCw, ShieldCheck } from 'lucide-react'
import { api, message } from './client'
import { Action, Dialog, type Shared } from './ui'
import './connections.css'

type Grant = {
  id: number
  favorite_write: boolean
  task_write: boolean
  expires_at: string
  state: 'active' | 'revoked' | 'expired'
}
type Log = { id: number; grant_id: number; created_at: string; action: string; result: string }
type Overview = { grants: Grant[]; events: Log[] }
const actions: Record<string, string> = {
  issue: '创建连接',
  revoke: '撤销连接',
  capabilities: '查询权限',
  summary: '查看统计',
  search_programs: '搜索项目',
  list_favorites: '查看收藏',
  add_favorite: '新增收藏',
  create_task: '新增待办',
}
const results: Record<string, string> = {
  ok: '成功',
  denied: '权限不足',
  revoked: '已撤销',
  expired: '已过期',
  not_found: '未找到',
}
const date = (value: string) =>
  new Date(value).toLocaleString(locale(), {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
const overview = () => api<Overview>('/integrations')

export default function Connections({ notify }: Shared) {
  const [data, setData] = useState<Overview>()
  const [error, setError] = useState('')
  const [local, setLocal] = useState(false)
  const [hours, setHours] = useState(24)
  const [favorite, setFavorite] = useState(false)
  const [task, setTask] = useState(false)
  const [issue, setIssue] = useState(false)
  const [issued, setIssued] = useState<{ token: string; grant: Grant }>()
  const [revoking, setRevoking] = useState<Grant>()
  const [copied, setCopied] = useState(false)
  async function refresh() {
    try {
      setData(await overview())
      setError('')
    } catch (err) {
      setError(message(err))
    }
  }
  useEffect(() => {
    setLocal(
      ['localhost', '127.0.0.1'].includes(location.hostname) &&
        (!('shortlist' in window) || ['18377', '18379'].includes(location.port)),
    )
    void refresh()
  }, [])
  async function authorize() {
    const record = await api<{ token: string; grant: Grant }>('/integrations', 'POST', {
      hours,
      favorite_write: favorite,
      task_write: task,
    })
    setIssue(false)
    setCopied(false)
    setIssued(record)
    await refresh()
  }
  return (
    <section className="connections" aria-label={tr('Codex 连接')}>
      <hr />
      <div className="row between wrap">
        <h2>
          <Cable size={21} />
          {tr('连接 Codex')}{' '}
        </h2>
        <Action run={refresh} notify={notify} className="link">
          <RefreshCw />
          {tr('刷新连接')}{' '}
        </Action>
      </div>
      <p>
        {tr(
          '通过本机 MCP 适配器查询项目、查看收藏和未完成待办数量。档案、邮件、文书和材料原件不会共享。',
        )}
      </p>
      {local ? (
        <button
          className="secondary"
          onClick={() => {
            setFavorite(false)
            setTask(false)
            setHours(24)
            setIssue(true)
          }}
        >
          <ShieldCheck />
          {tr('新建授权')}{' '}
        </button>
      ) : (
        <p>
          {tr(
            '请在浏览器中打开本机 Shortlist 服务（18379 或 18377 端口）创建授权。独立桌面版的数据与该服务分开保存。',
          )}{' '}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {data?.grants.map((grant) => (
        <div className="connection-row row wrap" key={grant.id}>
          <div className="grow">
            <strong>Codex #{grant.id}</strong> ·{' '}
            {grant.favorite_write || grant.task_write
              ? [grant.favorite_write && tr('可新增收藏'), grant.task_write && tr('可新增待办')]
                  .filter(Boolean)
                  .join('、')
              : tr('只读')}
            <small>
              {grant.state === 'active'
                ? date(grant.expires_at) + ' ' + tr('到期')
                : tr(results[grant.state])}
            </small>
          </div>
          {grant.state === 'active' && (
            <button
              className="link"
              aria-label={tr('撤销连接') + ' ' + grant.id}
              onClick={() => setRevoking(grant)}
            >
              {tr('撤销')}{' '}
            </button>
          )}
        </div>
      ))}
      {data && data.events.length > 0 && (
        <details>
          <summary>{tr('最近的调用记录')}</summary>
          {data.events.map((event) => (
            <div className="connection-row row wrap" key={event.id}>
              <span className="grow">
                #{event.grant_id} · {tr(actions[event.action]) || event.action}
              </span>
              <span>{tr(results[event.result]) || event.result}</span>
              <small>{date(event.created_at)}</small>
            </div>
          ))}
        </details>
      )}
      {issue && (
        <Dialog title={tr('授权本机 Codex')} onClose={() => setIssue(false)}>
          <p>
            {tr(
              '默认只读。持有令牌的程序可以搜索项目、读取收藏列表和查看待办数量。返回内容可能被发送给所选模型。',
            )}{' '}
          </p>
          <label className="row between">
            {tr('有效期')}{' '}
            <select
              aria-label={tr('授权有效期')}
              value={hours}
              onChange={(e) => setHours(Number(e.target.value))}
            >
              <option value="1">{tr('1 小时')}</option>
              <option value="24">{tr('24 小时')}</option>
              <option value="168">{tr('7 天')}</option>
            </select>
          </label>
          <h3>{tr('额外权限')}</h3>
          <label className="connection-check">
            <input type="checkbox" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} />
            {tr('允许新增收藏')}{' '}
          </label>
          <label className="connection-check">
            <input type="checkbox" checked={task} onChange={(e) => setTask(e.target.checked)} />
            {tr('允许新增待办')}{' '}
          </label>
          <p>{tr('仅限当前账号，无法操作院校网站、提交申请或付款。')}</p>
          <div className="row wrap">
            <Action run={authorize} notify={notify}>
              {tr('生成令牌')}{' '}
            </Action>
            <button className="secondary" onClick={() => setIssue(false)}>
              {tr('取消')}{' '}
            </button>
          </div>
        </Dialog>
      )}
      {issued && (
        <Dialog title={tr('连接令牌只显示一次')} onClose={() => setIssued(undefined)}>
          <p>
            {tr('连接 #')}
            {issued.grant.id} {tr('将于')} {date(issued.grant.expires_at)}{' '}
            {tr('到期。请将令牌设置为本机环境变量')} <code>SHORTLIST_MCP_TOKEN</code>
            {tr('，不要粘贴到聊天或项目代码中。')}{' '}
          </p>
          <input
            aria-label={tr('连接令牌')}
            className="connection-token"
            readOnly
            value={issued.token}
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="row wrap">
            <Action
              run={async () => {
                await navigator.clipboard.writeText(issued.token)
                setCopied(true)
              }}
              notify={notify}
            >
              <Copy />
              {copied ? tr('已复制') : tr('复制令牌')}
            </Action>
            <button className="secondary" onClick={() => setIssued(undefined)}>
              {tr('完成')}{' '}
            </button>
          </div>
        </Dialog>
      )}
      {revoking && (
        <Dialog title={tr('撤销这个连接？')} onClose={() => setRevoking(undefined)}>
          <p>
            {tr('撤销后，连接 #')}
            {revoking.id} {tr('的令牌立即失效。已经保存的收藏和待办会保留。')}
          </p>
          <div className="row wrap">
            <Action
              run={async () => {
                await api('/integrations/' + revoking.id, 'DELETE')
                setRevoking(undefined)
                await refresh()
                notify(tr('连接已撤销'))
              }}
              notify={notify}
            >
              {tr('确认撤销')}{' '}
            </Action>
            <button className="secondary" onClick={() => setRevoking(undefined)}>
              {tr('取消')}{' '}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  )
}
