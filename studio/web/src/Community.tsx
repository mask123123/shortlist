'use client'
import { t as tr } from './i18n'
import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  CloudOff,
  Copy,
  FileInput,
  Plus,
  ShieldCheck,
  Trash2,
  UsersRound,
} from 'lucide-react'
import { api, fields, localDate, message, Program, school } from './client'
import { Action, Banner, Dialog, Empty, Mark, Shared } from './ui'
import XhsImport from './XhsImport'
import { copy, labels, noteUrl, Stage } from './XhsNotes'

type Point = { slug: string; kind: Stage; month: string }
type Observation = Point & { id: number; share: boolean; url: string; source: string }
type Summary = { groups: (Point & { count: number })[]; mine: Observation[]; minimum: number }
function selection(p: Program) {
  return school(p) + ' · ' + p.name
}
function month() {
  return localDate().slice(0, 7)
}

function Report({
  ctx,
  close,
  update,
  year,
}: {
  ctx: Shared
  close: () => void
  update: () => void
  year: number
}) {
  const programs = ctx.data.programs.filter((p) => !p.personal)
  const applications = ctx.data.applications.filter((a) => programs.some((p) => p.slug === a.slug))
  const [local, setLocal] = useState(false)
  const [slug, choose] = useState(
    applications[0]?.slug || programs.find((p) => p.favorite)?.slug || 'hkust-msba',
  )
  const [kind, stage] = useState<Stage>('interview'),
    [when, date] = useState(month()),
    [share, consent] = useState(false)
  const [text, type] = useState(''),
    [error, fail] = useState('')
  const enrolled = applications.some((a) => a.slug === slug)
  const url = noteUrl(text)
  return (
    <Dialog title={tr('记录进度')} onClose={close}>
      <div className="seg">
        <button aria-pressed={!local} onClick={() => setLocal(false)}>
          {tr('我的进度')}{' '}
        </button>
        <button
          aria-pressed={local}
          onClick={() => {
            setLocal(true)
            consent(false)
          }}
        >
          {tr('小红书线索')}{' '}
        </button>
      </div>
      <label>
        {year} {tr('年入学项目')}{' '}
        <select
          value={slug}
          onChange={(e) => {
            choose(e.target.value)
            consent(false)
          }}
        >
          {programs.map((p) => (
            <option key={p.slug} value={p.slug}>
              {selection(p)}
            </option>
          ))}
        </select>
      </label>
      {local ? (
        <>
          <label style={{ marginTop: 12 }}>
            {tr('小红书分享链接或文字')}{' '}
            <textarea rows={3} value={text} onChange={(e) => type(e.target.value)} maxLength={5000} />
          </label>
          <p className="hint">
            {url ? tr('将保存') + ' ' + url : tr('仅识别小红书链接，移除追踪参数。')}{' '}
            {tr('不访问帖子、不上传粘贴的正文，不参与汇总。短链仍有可能包含分享标识。')}{' '}
          </p>
        </>
      ) : (
        <p>{tr('可私存每个阶段最近一次进度，再次填写会更新对应月份。此处记录不会改变申请状态。')}</p>
      )}
      <div className="pair">
        <label>
          {tr('进度类型')}{' '}
          <select value={kind} onChange={(e) => stage(e.target.value as Stage)}>
            {Object.entries(labels).map(([id, v]) => (
              <option key={id} value={id}>
                {tr(v)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr('发生月份')}{' '}
          <input
            type="month"
            min="2024-01"
            max={month()}
            value={when}
            onChange={(e) => date(e.target.value)}
          />
        </label>
      </div>
      {!local &&
        (enrolled ? (
          <div className="notice">
            <label style={{ display: 'flex', alignItems: 'start' }}>
              <input type="checkbox" checked={share} onChange={(e) => consent(e.target.checked)} />
              {tr('允许将项目、入学年、月份和进度类型计入本服务的社区统计')}{' '}
            </label>
            <small>{tr('只显示至少 3 人的小组。不展示个人资料。随时可退出。')}</small>
          </div>
        ) : (
          <p className="hint">{tr('仅已加入「我的申请」的项目可以选择参与统计。')}</p>
        ))}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <Action
        run={async () => {
          await api('/community', 'POST', {
            slug,
            kind,
            intake: year,
            month: when,
            source: local ? 'xiaohongshu' : 'self',
            share: share && !local && enrolled,
            url: local ? url : '',
          })
          update()
          close()
        }}
        disabled={!when || when > month() || (local && !url)}
        className="primary wide"
        notify={fail}
      >
        {share ? tr('保存并参与统计') : tr('仅自己可见')}
      </Action>
    </Dialog>
  )
}
export default function Community(ctx: Shared) {
  const initial = Number(ctx.data.profile.intake?.match(/20\d\d/)?.[0] || 2027)
  const [year, choose] = useState(initial),
    [filter, scope] = useState(''),
    [visible, add] = useState(false),
    [importing, showImport] = useState(false),
    [notesOnly, filterNotes] = useState(false),
    [rev, reload] = useState(0)
  const [data, set] = useState<Summary>(),
    [error, fail] = useState('')
  const refresh = () => reload((v) => v + 1)
  useEffect(() => {
    let active = true
    fail('')
    api<Summary>('/community?intake=' + year)
      .then((rows) => {
        if (active) set(rows)
      })
      .catch((e) => {
        if (active) fail(message(e))
      })
    return () => {
      active = false
    }
  }, [year, rev])
  const get = (row: Point) => ctx.data.programs.find((p) => p.slug === row.slug)!
  const match = (r: Point) => {
    const p = get(r)
    return (
      !filter ||
      (r.slug + ' ' + (p ? selection(p) + ' ' + p.school + ' ' + fields[p.field] : ''))
        .toLowerCase()
        .includes(filter.toLowerCase().trim())
    )
  }
  const groups = data?.groups.filter((g) => get(g) && match(g)) || [],
    mine = data?.mine.filter((row) => (!notesOnly || row.source === 'xiaohongshu') && match(row)) || []
  return (
    <section className="center">
      <Banner title={tr('录取动态')} sub={tr('按月份查看内测同学自愿分享的进度。')} />
      <div className="row wrap">
        <select
          aria-label={tr('社区入学年')}
          value={year}
          onChange={(e) => {
            set(undefined)
            choose(+e.target.value)
          }}
        >
          {Array.from(new Set([initial, 2026, 2027, 2028, 2029, 2030]))
            .sort()
            .map((y) => (
              <option key={y} value={y}>
                {y} {tr('入学')}{' '}
              </option>
            ))}
        </select>
        <input
          aria-label={tr('筛选录取动态')}
          className="search-input"
          style={{ minWidth: 130 }}
          value={filter}
          placeholder={tr('项目名称或学校')}
          onChange={(e) => scope(e.target.value)}
        />
        <button className="secondary" disabled={!data} onClick={() => showImport(true)}>
          <FileInput />
          {copy('导入小红书', 'Import Xiaohongshu')}
        </button>
        <button className="primary" onClick={() => add(true)}>
          <Plus />
          {tr('记录进度')}{' '}
        </button>
      </div>
      <div className="notice">
        <ShieldCheck size={17} /> {tr('只汇总同一项目、月份和进度类型下至少')} {data?.minimum || 3}{' '}
        {tr('个账号的自报数据。结果未经院校认证，无法据此推断录取率。')}{' '}
      </div>
      {error ? (
        <p role="alert">
          {error}{' '}
          <button className="link" onClick={refresh}>
            {tr('重试')}{' '}
          </button>
        </p>
      ) : !data ? (
        <p>{tr('正在读取…')}</p>
      ) : (
        <>
          <h2>
            <UsersRound />
            {tr('社区进度')}{' '}
          </h2>
          {!groups.length && (
            <Empty title={tr('暂无达到展示人数的记录')}>
              <p>{tr('样本不足时，不显示个别同学的进度。')}</p>
            </Empty>
          )}
          {groups.map((g) => (
            <button
              key={[g.slug, g.month, g.kind].join('/')}
              className="list-entry"
              onClick={() => ctx.go('explore', g.slug)}
            >
              <Mark p={get(g)} />
              <span className="grow">
                <strong>{selection(get(g))}</strong>
                <small>
                  {g.month} · {tr(labels[g.kind])}
                </small>
              </span>
              <strong>
                {g.count} {tr('人')}
              </strong>
              <ArrowUpRight />
            </button>
          ))}
          <div className="row between wrap">
            <h2>
              {tr('我的进度与线索')} <small>{mine.length}</small>
            </h2>
            <button className="link" aria-pressed={notesOnly} onClick={() => filterNotes(!notesOnly)}>
              {notesOnly ? copy('显示全部', 'Show all') : copy('只看小红书', 'Xiaohongshu only')}
            </button>
          </div>
          {!mine.length && <p>{tr('可以手动记录自己的进展，或私存一条看到的小红书链接。')}</p>}
          {mine.map((r) => (
            <div key={r.id} className="list-entry wrap">
              {get(r) && <Mark p={get(r)} />}
              <div className="grow">
                <strong>{get(r) ? selection(get(r)) : r.slug}</strong>
                <small>
                  {r.month} · {tr(labels[r.kind])} ·{' '}
                  {r.share
                    ? tr('已参与统计')
                    : r.source === 'self'
                      ? tr('仅自己可见')
                      : tr('小红书 · 私有线索')}
                </small>
                {r.url && <small className="xhs-url">{r.url}</small>}
              </div>
              {r.url && (
                <Action
                  className="icon"
                  notify={ctx.notify}
                  run={async () => {
                    await navigator.clipboard.writeText(r.url)
                    ctx.notify(copy('链接已复制', 'Link copied'))
                  }}
                >
                  <Copy />
                  <span className="sr">{copy('复制笔记链接', 'Copy note link')}</span>
                </Action>
              )}
              {r.share && (
                <Action
                  notify={ctx.notify}
                  className="link"
                  run={async () => {
                    await api('/community', 'POST', {
                      slug: r.slug,
                      month: r.month,
                      kind: r.kind,
                      intake: year,
                      share: false,
                    })
                    refresh()
                  }}
                >
                  {tr('退出统计')}{' '}
                </Action>
              )}
              <Action
                notify={ctx.notify}
                className="icon"
                run={async () => {
                  if (confirm(tr('确定删除此记录并退出对应统计吗？'))) {
                    await api('/community/' + r.id, 'DELETE')
                    refresh()
                  }
                }}
              >
                <Trash2 />
                <span className="sr">{tr('删除进度')}</span>
              </Action>
            </div>
          ))}
          <p className="hint">
            <CloudOff size={15} /> {tr('小红书线索不会自动抓取或用于官网条件判断。')}{' '}
          </p>
        </>
      )}
      {importing && data && (
        <XhsImport
          year={year}
          existing={data.mine}
          programs={ctx.data.programs.filter((p) => !p.personal)}
          close={() => showImport(false)}
          saved={({ saved, duplicates }) => {
            showImport(false)
            scope('')
            refresh()
            ctx.notify(
              copy(
                '已私存 ' + saved + ' 条线索，跳过 ' + duplicates + ' 条重复记录。',
                'Saved ' + saved + ' privately. Skipped ' + duplicates + ' duplicates.',
              ),
            )
          }}
        />
      )}
      {visible && <Report ctx={ctx} close={() => add(false)} update={refresh} year={year} />}
    </section>
  )
}
