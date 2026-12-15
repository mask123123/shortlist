'use client'
import { useState, useEffect, useRef } from 'react'
import {
  House,
  Inbox,
  CalendarDays,
  Compass,
  Files,
  GraduationCap,
  PenLine,
  Folder,
  Bookmark,
  Activity,
  Globe,
  Mic,
  BookOpen,
  UsersRound,
  Sparkles,
  Zap,
  Settings,
  UserRound,
  X,
  Menu,
  PanelLeft,
  Search,
  ChevronDown,
  LayoutGrid,
  CornerDownLeft,
  type LucideIcon,
} from 'lucide-react'
import { t, isEnglish } from './i18n'
import { LanguagePicker } from './LanguagePicker'
import { Logo, type Shared, type Screen } from './ui'

type Target = Screen | 'profile'
type Item = [Target, string, LucideIcon, string]
const daily: Item[] = [
  ['home', '工作台', House, 'home dashboard overview 今日 任务 待办'],
  ['mail', '收件箱', Inbox, 'mail inbox 邮箱 邮件 同步'],
  ['calendar', '日历', CalendarDays, 'calendar deadlines 截止 日期 日程'],
]
const applying: Item[] = [
  ['explore', '选校中心', Compass, 'QS universities explore programs global 学校 院校 全球 硕士'],
  ['apps', '我的申请', Files, 'applications progress 进度 跟踪'],
  ['writer', '文书工作台', PenLine, 'writing workspace essay PS CV 推荐信'],
  ['portal', '网申浏览器', Globe, 'application browser portal 填表 递交'],
  ['docs', '材料库', Folder, 'documents files import 上传 导入 附件 文件'],
]
const tools: Item[] = [
  ['offers', 'Offer 中心', GraduationCap, 'offers decisions 录取 通知书'],
  ['favorites', '我的收藏', Bookmark, 'favorites saved shortlist'],
  ['monitor', '官网监控', Activity, 'monitor website changes 变动'],
  ['interview', '面试中心', Mic, 'interview practice'],
  ['memory', '知识库', BookOpen, 'knowledge memory 记忆'],
  ['community', '录取动态', UsersRound, 'community admissions feed xhs 小红书 社区'],
  ['auto', '自动化', Zap, 'automation schedule 简报'],
  ['skills', 'AI 与技能', Sparkles, 'assistant skills 模型 助手'],
]
const destinations: Item[] = [
  ...daily,
  ...applying,
  ...tools,
  ['profile', '个人档案', UserRound, 'profile GPA IELTS 雅思 成绩'],
  ['settings', '设置', Settings, 'settings language GitHub API 密码 语言 账号'],
]
export const validScreen = (id: Screen) => destinations.some(([key]) => key !== 'profile' && key === id)
const copy = (cn: string, en: string) => (isEnglish() ? en : cn)
function preference(key: string) {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}
function remember(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0')
  } catch {
    /* The layout still works without persistent storage. */
  }
}
function Launcher({ open, close }: { open: (id: Target) => void; close: () => void }) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const term = query.trim().toLowerCase()
  const rows = destinations.filter(([, label, , keys]) =>
    (label + ' ' + t(label) + ' ' + keys).toLowerCase().includes(term),
  )
  const title = copy('搜索功能', 'Find a tool')
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    el.querySelector('input')?.focus()
    return () => el.close()
  }, [])
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [index, query])
  return (
    <dialog
      ref={dialog}
      className="launcher"
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="launcher-box">
        <div className="launcher-search">
          <Search size={22} />
          <input
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-label={title}
            autoComplete="off"
            aria-controls="quick-links"
            aria-activedescendant={rows[index] ? 'quick-' + rows[index][0] : undefined}
            placeholder={copy(
              '搜索功能，如文书、网申、录取…',
              'Search tools, like writing, offers, or mail…',
            )}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !rows.length) return
              if (e.key === 'Enter') {
                e.preventDefault()
                open(rows[index][0])
              }
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
              }
            }}
          />
          <button className="icon" aria-label={t('关闭')} onClick={close}>
            <X size={19} />
          </button>
        </div>
        <div role="listbox" id="quick-links" aria-label={title}>
          {rows.map(([id, name, Icon], i) => (
            <div
              key={id}
              id={'quick-' + id}
              role="option"
              aria-selected={index === i}
              onClick={() => open(id)}
            >
              <Icon size={19} />
              {t(name)}
              {index === i && <CornerDownLeft size={15} />}
            </div>
          ))}
          {!rows.length && (
            <p>{copy('没有匹配的功能，试试其他关键词。', 'No matching tools. Try another keyword.')}</p>
          )}
        </div>
        <div className="launcher-hint">
          {copy('↑ ↓ 选择　↵ 打开　Esc 关闭', '↑ ↓ Select　↵ Open　Esc Close')}
        </div>
      </div>
    </dialog>
  )
}
export default function Navigation({
  ctx,
  screen,
  menu,
  setMenu,
}: {
  ctx: Shared
  screen: Screen
  menu: boolean
  setMenu: (on: boolean) => void
}) {
  const { data, edit, go } = ctx
  const storage = 'atria.navigation.' + data.user.id + '.'
  const [more, expand] = useState(() => preference(storage + 'more'))
  const [compact, fold] = useState(() => preference(storage + 'compact'))
  const [search, launch] = useState(false)
  const [mac, setMac] = useState(true)
  const sidebar = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const name = data.profile.name || data.user.name || data.user.email.split('@')[0]
  const count = data.programs.filter((p) => p.favorite).length
  const current = tools.find(([id]) => id === screen)
  const toggleCompact = () => {
    fold(!compact)
    remember(storage + 'compact', !compact)
  }
  const open = (id: Target) => {
    // All routes, including keyboard selections, must respect unsaved drafts.
    if (!window.dispatchEvent(new Event('atria:before-navigation', { cancelable: true }))) return
    launch(false)
    if (id === 'profile') edit()
    else go(id)
  }
  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform))
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        if (document.querySelector('dialog[open]:not(.launcher)')) return
        if (e.key.toLowerCase() === 'k') {
          e.preventDefault()
          launch((v) => !v)
        }
        if (e.key === '\\' && !search && window.matchMedia('(min-width:821px)').matches) {
          e.preventDefault()
          fold((c) => {
            remember(storage + 'compact', !c)
            return !c
          })
        }
      } else if (e.key === 'Escape' && menu && !search) {
        setMenu(false)
        trigger.current?.focus()
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [menu, search, storage, setMenu])
  useEffect(() => {
    if (menu) sidebar.current?.querySelector<HTMLButtonElement>('[data-close-menu]')?.focus()
    sidebar.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' })
  }, [screen, menu])
  const item = ([id, label, Icon]: Item) => (
    <button
      key={id}
      data-route={id}
      aria-current={id === screen ? 'page' : undefined}
      onClick={() => open(id)}
      title={t(label)}
    >
      <Icon />
      <span className="nav-label">{t(label)}</span>
      {id === 'favorites' && count > 0 && <small>{count}</small>}
    </button>
  )
  const searchLabel = copy('搜索功能', 'Find a tool')
  const collapseLabel = compact
    ? copy('展开侧栏', 'Expand sidebar')
    : copy('折叠侧栏', 'Collapse sidebar')
  const moreLabel = copy('更多功能', 'More tools')
  return (
    <>
      <header className="mobilebar">
        <button
          ref={trigger}
          aria-label={t('打开导航')}
          aria-expanded={menu}
          onClick={() => setMenu(true)}
        >
          <Menu />
        </button>
        <Logo />
        <button data-edit-profile aria-label={t('个人档案')} onClick={() => open('profile')}>
          <UserRound />
        </button>
      </header>
      {menu && <button aria-label={t('收起导航')} className="shade" onClick={() => setMenu(false)} />}
      <nav
        ref={sidebar}
        className={'sidebar' + (menu ? ' opened' : '') + (compact ? ' compact-rail' : '')}
        aria-label={copy('主导航', 'Main navigation')}
      >
        <div className="nav-head">
          <Logo />
          <button
            title={collapseLabel}
            aria-label={collapseLabel}
            className="rail-toggle icon"
            onClick={toggleCompact}
          >
            <PanelLeft size={18} />
          </button>
          <button
            data-close-menu
            aria-label={t('关闭菜单')}
            className="mobile"
            onClick={() => {
              setMenu(false)
              trigger.current?.focus()
            }}
          >
            <X />
          </button>
        </div>
        <button
          className="tool-finder"
          aria-label={searchLabel}
          title={searchLabel}
          aria-haspopup="dialog"
          aria-keyshortcuts="Meta+k Control+k"
          onClick={() => launch(true)}
        >
          <Search size={16} />
          <span>{searchLabel}</span>
          <kbd>{mac ? '⌘ K' : 'Ctrl K'}</kbd>
        </button>
        <div className="nav-list">
          <div className="nav-section">{daily.map(item)}</div>
          <div className="nav-section">
            <div className="nav-caption">{copy('申请管理', 'Applications')}</div>
            {applying.map(item)}
          </div>
          <div className="nav-section">
            <button
              data-more-tools
              aria-expanded={more}
              aria-controls="more-tools"
              onClick={(e) => {
                expand(!more)
                remember(storage + 'more', !more)
                if (!more) {
                  const b = e.currentTarget
                  requestAnimationFrame(() => b.scrollIntoView({ block: 'start' }))
                }
              }}
              title={moreLabel}
            >
              <LayoutGrid />
              <span className="nav-label">{moreLabel}</span>
              <ChevronDown className="nav-disclosure" />
            </button>
            <div id="more-tools">{more ? tools.map(item) : current ? item(current) : null}</div>
          </div>
        </div>
        <div className="season-row">
          <button className="season" title={t('编辑档案')} onClick={() => open('profile')}>
            <span>{data.profile.intake || t('申请季')}</span>
            <PenLine size={13} />
          </button>
          <LanguagePicker compact />
        </div>
        <footer className="row between">
          <button
            data-edit-profile
            className="avatar"
            aria-label={t('个人档案')}
            title={t('个人档案')}
            onClick={() => open('profile')}
          >
            <i>{name[0]?.toUpperCase()}</i>
            <strong>{name}</strong>
          </button>
          <button
            className="icon"
            title={t('设置')}
            aria-label={t('设置')}
            onClick={() => open('settings')}
          >
            <Settings size={18} />
          </button>
        </footer>
      </nav>
      {search && <Launcher open={open} close={() => launch(false)} />}
    </>
  )
}
