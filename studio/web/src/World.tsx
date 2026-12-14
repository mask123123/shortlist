'use client'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Check,
  Globe,
  Plus,
  Search,
  X,
} from 'lucide-react'
import { api, message } from './client'
import { Action, LinkOut, ProgramName, type Shared } from './ui'
import { isEnglish, t } from './i18n'
import './world.css'

type University = {
  rank: number
  domain: string
  name: string
  zh: string
  country: string
  count: number
  fetched: string | null
  url: string
  source: string
}
type Course = {
  domain: string
  slug: string
  name: string
  name_zh?: string
  degree: string
  url: string
  source: string
  fetched: string | null
}
type Summary = { edition: number; total: number; schools: University[] }
type Page = { total: number; items: Course[] }
const size = 24
const copy = (zh: string, en: string) => (isEnglish() ? en : zh)
const label = (s: University) => (isEnglish() ? s.name : s.zh)
const regions: Record<string, string> = {
  Argentina: '阿根廷',
  Australia: '澳大利亚',
  Belgium: '比利时',
  Canada: '加拿大',
  China: '中国内地',
  Denmark: '丹麦',
  France: '法国',
  Germany: '德国',
  'Hong Kong': '中国香港',
  Ireland: '爱尔兰',
  Italy: '意大利',
  Japan: '日本',
  Malaysia: '马来西亚',
  Netherlands: '荷兰',
  'New Zealand': '新西兰',
  'Saudi Arabia': '沙特阿拉伯',
  Singapore: '新加坡',
  'South Korea': '韩国',
  Sweden: '瑞典',
  Switzerland: '瑞士',
  Taiwan: '中国台湾',
  'United Kingdom': '英国',
  'United States': '美国',
}
const region = (v: string) => copy(regions[v] || v, v)
export function WorldButton({ open }: { open: () => void }) {
  return (
    <button className="world-switch" onClick={open}>
      <Globe size={17} />
      {copy('QS 全球前 100', 'QS World Top 100')}
      <ChevronRight size={15} />
    </button>
  )
}
export function World({ ctx, back }: { ctx: Shared; back: () => void }) {
  const [overview, report] = useState<Summary>()
  const [page, setPage] = useState<Page>()
  const target = ctx.data.programs.find((p) => p.slug === ctx.selected && p.qs_rank)
  const [query, search] = useState(target?.name.slice(0, 120) || '')
  const [country, filter] = useState('')
  const [domain, select] = useState(target?.domain || '')
  const [offset, turn] = useState(0)
  const [failure, fail] = useState('')
  const [revision, retry] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const schools = overview?.schools || []
  const options = schools.filter((s) => !country || s.country === country)
  const school = schools.find((s) => s.domain === domain)
  const slugs = new Map(ctx.data.programs.map((p) => [p.slug, p]))
  const byDomain = new Map(schools.map((s) => [s.domain, s]))
  useEffect(() => {
    let live = true
    api<Summary>('/qs/schools')
      .then((v) => {
        if (live) report(v)
      })
      .catch((e) => {
        if (live) fail(message(e))
      })
    return () => {
      live = false
    }
  }, [revision])
  useEffect(() => {
    if (!overview) return
    let live = true
    setPage(undefined)
    fail('')
    const params = new URLSearchParams({
      domain,
      country,
      q: query.trim(),
      offset: String(offset),
      limit: String(size),
    })
    const timer = setTimeout(
      () => {
        api<Page>('/qs/programs?' + params)
          .then((v) => {
            if (live) {
              setPage(v)
              list.current?.scrollTo(0, 0)
            }
          })
          .catch((e) => {
            if (live) fail(message(e))
          })
      },
      query ? 180 : 0,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query, country, domain, offset, overview])
  function choose(d: string) {
    select(d)
    turn(0)
  }
  function reset() {
    filter('')
    choose('')
    search('')
  }
  async function save(p: Course) {
    const remove = slugs.get(p.slug)?.favorite
    await api('/favorites/' + p.slug, remove ? 'DELETE' : 'PUT')
    await ctx.reloadCatalog()
    ctx.notify(remove ? t('已取消收藏') : t('已加入我的收藏'))
  }
  async function track(p: Course) {
    if (!slugs.get(p.slug)?.application_id) {
      await api('/applications', 'POST', { slug: p.slug })
      await ctx.reloadCatalog()
      ctx.notify(t('已加入申请清单，未向院校提交'))
    }
    ctx.go('apps', p.slug)
  }
  const all = copy('全部院校', 'All universities')
  const queryLabel = copy('搜索全球院校或项目', 'Search universities or degrees')
  const count = overview?.total.toLocaleString('en')
  return (
    <section className="world">
      <div className="world-title">
        <button className="link" onClick={back}>
          <ArrowLeft size={16} />
          {copy('港新选校', 'Hong Kong & Singapore')}
        </button>
        <div className="world-summary">
          <h1>{copy('QS 全球前 100', 'QS World Top 100')}</h1>
          {overview && (
            <span>
              {overview.edition} ·{' '}
              {copy(
                schools.length + ' 所院校（含并列） · ' + count + ' 条硕士记录',
                schools.length + ' universities incl. ties · ' + count + ' master’s listings',
              )}
            </span>
          )}
        </div>
        <div className="world-filters">
          <label className="search">
            <Search />
            <input
              maxLength={120}
              aria-label={queryLabel}
              placeholder={copy('搜索院校、项目，如剑桥、数据科学', 'Try Cambridge or data science')}
              value={query}
              onChange={(e) => {
                search(e.target.value)
                turn(0)
              }}
            />
            {query && (
              <button
                aria-label={t('清空搜索')}
                onClick={() => {
                  search('')
                  turn(0)
                }}
              >
                <X />
              </button>
            )}
          </label>
          <select
            aria-label={copy('国家或地区', 'Country or region')}
            value={country}
            onChange={(e) => {
              filter(e.target.value)
              choose('')
            }}
          >
            <option value="">{copy('全部地区', 'All regions')}</option>
            {[...new Set(schools.map((s) => s.country))].sort().map((c) => (
              <option key={c} value={c}>
                {region(c)}
              </option>
            ))}
          </select>
          <select
            className="world-mobile"
            aria-label={copy('选择院校', 'Choose university')}
            value={domain}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{all}</option>
            {options.map((s) => (
              <option key={s.domain} value={s.domain}>
                #{s.rank} {label(s)} · {s.count}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="world-grid">
        <div className="world-schools">
          <button aria-pressed={!school} onClick={() => choose('')}>
            <Globe size={18} />
            <b>{all}</b>
            <small>{options.length}</small>
          </button>
          {options.map((s) => (
            <button key={s.domain} aria-pressed={domain === s.domain} onClick={() => choose(s.domain)}>
              <span className="world-rank">#{s.rank}</span>
              <span>
                <strong>{label(s)}</strong>
                <small>{region(s.country)}</small>
              </span>
              <small>{s.count}</small>
            </button>
          ))}
        </div>
        <div className="world-right">
          <div className="world-caption">
            <div className="row between wrap">
              <h2>{school ? label(school) : copy('硕士项目', 'Master’s programs')}</h2>
              {school ? (
                <LinkOut href={school.url}>{copy('学校官网', 'University website')}</LinkOut>
              ) : (
                <LinkOut href={schools[0]?.source}>{copy('QS 榜单', 'QS rankings')}</LinkOut>
              )}
            </div>
            <p>
              {school && school.fetched && (
                <>
                  {copy('最近收录 ', 'Last indexed ')}
                  {school.fetched} ·{' '}
                </>
              )}
              {copy(
                '部分收录，含专业方向及不同招生通道。开放状态、要求和截止日请以官网为准。',
                'Partial directory, including tracks and pathways. Check current openings, requirements and dates with each university.',
              )}
            </p>
          </div>
          <div ref={list} className="world-results" aria-busy={!page && !failure}>
            {failure ? (
              <div role="alert">
                {failure}{' '}
                <button
                  className="link"
                  onClick={() => {
                    fail('')
                    retry((v) => v + 1)
                  }}
                >
                  {copy('重试', 'Retry')}
                </button>
              </div>
            ) : !page ? (
              <p>{copy('正在查找项目…', 'Loading programs…')}</p>
            ) : !page.total ? (
              <p>
                {copy('当前范围内没有匹配项目。', 'No results for these filters.')}{' '}
                <button className="link" onClick={reset}>
                  {copy('清空筛选', 'Clear filters')}
                </button>
              </p>
            ) : (
              page.items.map((p) => {
                const university = byDomain.get(p.domain)!
                const saved = slugs.get(p.slug)?.favorite
                const tracked = slugs.get(p.slug)?.application_id
                const reviewed = !p.slug.startsWith('qs-')
                return (
                  <article key={p.slug} className="world-course">
                    <div className="world-meta">
                      <button className="link" onClick={() => choose(p.domain)}>
                        #{university.rank} · {label(university)}
                      </button>
                      {p.degree !== 'Master' &&
                        !p.name.toLowerCase().includes(p.degree.toLowerCase()) && (
                          <span>{p.degree}</span>
                        )}
                    </div>
                    <h3>
                      <ProgramName p={p} />
                    </h3>
                    <div className="world-actions">
                      <div>
                        <LinkOut href={p.url}>{copy('查看官网', 'Official page')}</LinkOut>
                        {p.source !== p.url && (
                          <LinkOut href={p.source}>{copy('目录来源', 'Source')}</LinkOut>
                        )}
                        <small>
                          {reviewed
                            ? copy('港新项目库', 'HK & Singapore')
                            : copy('收录于 ', 'Indexed ') + p.fetched}
                        </small>
                      </div>
                      <div>
                        <Action
                          className={'world-bookmark' + (saved ? ' saved' : '')}
                          notify={ctx.notify}
                          run={() => save(p)}
                        >
                          <Bookmark size={16} fill={saved ? 'currentColor' : 'none'} />
                          {saved ? copy('已收藏', 'Saved') : copy('收藏', 'Save')}
                        </Action>
                        <Action className="secondary" notify={ctx.notify} run={() => track(p)}>
                          {tracked ? <Check size={15} /> : <Plus size={15} />}{' '}
                          {tracked
                            ? copy('查看申请', 'View application')
                            : copy('加入申请清单', 'Track application')}
                        </Action>
                      </div>
                    </div>
                  </article>
                )
              })
            )}
          </div>
          {page && page.total > 0 && (
            <div className="world-pages">
              <span aria-live="polite">
                {offset + 1}–{Math.min(offset + size, page.total)} / {page.total.toLocaleString('en')}
              </span>
              <button
                aria-label={copy('上一页', 'Previous page')}
                disabled={!offset}
                onClick={() => turn(offset - size)}
              >
                <ChevronLeft size={17} />
              </button>
              <button
                aria-label={copy('下一页', 'Next page')}
                disabled={offset + size >= page.total}
                onClick={() => turn(offset + size)}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
