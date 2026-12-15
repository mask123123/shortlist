'use client'
import AdvisorSettings from '../AdvisorSettings'
import { LanguagePicker } from '../LanguagePicker'
import { useSyncExternalStore } from 'react'
import {
  chooseLanguage,
  isEnglish,
  t as tr,
  subscribeLanguage,
  languageSnapshot,
  serverLanguage,
  watchLanguage,
} from '../i18n'
import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import { Password } from '../Password'
import Community from '../Community'
import Connections from '../Connections'
import GitHubConnection from '../GitHubConnection'
import Coaching, { NebiusSettings } from '../Coaching'
import { UserRound, LogOut, ShieldCheck, RefreshCw } from 'lucide-react'
import {
  bindAccount,
  current,
  requireCurrent,
  unbind,
  api,
  getData,
  message,
  saveFile,
  type Account,
  type Data,
  type Profile,
} from '../client'
import { Auth, Logo, Screen, Shared, Banner, Action } from '../ui'
import Onboarding from '../onboarding/Onboarding'
import Explorer from '../Explorer'
import { Home, Applications, Documents, Calendar, Offers } from '../Workspace'
import { Writer, Memory, InboxView, Automation, Interview, Portal } from '../Tools'

import Navigation, { validScreen } from '../Navigation'
function route(): Screen {
  const name = location.hash.slice(1) as Screen
  return validScreen(name) ? name : 'home'
}
export default function App() {
  const language = useSyncExternalStore(subscribeLanguage, languageSnapshot, serverLanguage)
  useEffect(watchLanguage, [])
  useEffect(() => {
    // Leave the native window controls and a draggable strip clear on macOS.
    if (/Mac/.test(navigator.platform) && (window as any).shortlist?.systemLanguage) {
      document.documentElement.classList.add('native-mac')
      return () => document.documentElement.classList.remove('native-mac')
    }
  }, [])
  const [data, setData] = useState<Data | null>(null),
    [screen, setScreen] = useState<Screen>('home'),
    [boot, setBoot] = useState('正在准备你的工作台…')
  const [selected, pick] = useState(''),
    [editing, setEditing] = useState(false),
    [menu, setMenu] = useState(false)
  const [credentials, renew] = useState(0)
  const [toast, setToast] = useState(''),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null),
    seq = useRef(0)
  useEffect(() => {
    setToast('')
  }, [language.locale])
  const notify = useCallback((msg: string) => {
    if (timer.current) clearTimeout(timer.current)
    setToast(msg)
    timer.current = setTimeout(() => setToast(''), 3800)
  }, [])
  const go = useCallback((s: Screen, slug = '') => {
    location.hash = s
    setScreen(s)
    pick(slug)
    setEditing(false)
    setMenu(false)
  }, [])
  const load = useCallback(async (user: Account, prior?: Data) => {
    if (!current(user)) return
    const n = ++seq.current
    const state = await getData(user, prior)
    if (n === seq.current && current(user)) setData(state)
  }, [])
  const clear = useCallback(() => {
    seq.current++
    unbind()
    setToast('')
    setData(null)
    setEditing(false)
    setMenu(false)
    pick('')
    setBoot('')
    location.hash = ''
    setScreen('home')
  }, [])
  const bootApp = useCallback(async () => {
    const bootId = ++seq.current
    setBoot('正在准备你的工作台…')
    try {
      const user = await api<Account>('/auth/me')
      if (bootId !== seq.current) return
      bindAccount(user)
      await load(user)
      if (!current(user)) return
      setScreen(route())
      setBoot('')
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      if ((error as any)?.status === 401) clear()
      else setBoot('连接失败，请检查本机服务。')
    }
  }, [clear, load])
  useEffect(() => {
    void bootApp()
    const hash = () => {
      setScreen(route())
      setMenu(false)
    }
    window.addEventListener('expired', clear)
    window.addEventListener('hashchange', hash)
    return () => {
      window.removeEventListener('expired', clear)
      window.removeEventListener('hashchange', hash)
    }
  }, [bootApp, clear])
  const logout = async () => {
    try {
      await api('/auth/logout', 'POST')
      clear()
    } catch (e) {
      if (data && current(data.user)) notify(message(e))
    }
  }
  useEffect(() => {
    if (!data?.profile.onboarded) return
    const url = new URL(location.href)
    const slug = url.searchParams.get('program')
    if (!slug) return
    url.searchParams.delete('program')
    history.replaceState(null, '', url)
    if (data.programs.some((p) => p.slug === slug && !p.personal && !p.qs_rank)) go('explore', slug)
    else notify(isEnglish() ? 'Program unavailable in this catalog.' : '当前项目库未收录该项目。')
  }, [data, go, notify])
  if (boot)
    return (
      <div className="splash">
        <Logo />
        <p>{tr(boot)}</p>
        {boot.startsWith('连接') && (
          <button className="primary" onClick={bootApp}>
            {tr('重新连接')}{' '}
          </button>
        )}
      </div>
    )
  if (!data)
    return (
      <Auth
        login={async (body, register) => {
          const user = await api<Account>('/auth/' + (register ? 'register' : 'login'), 'POST', body)
          bindAccount(user)
          await load(user)
          if (current(user)) go('home')
        }}
      />
    )
  const { profile, user } = data
  const refresh = () => load(user, data)
  const edit = () => {
    setEditing(true)
    setMenu(false)
  }
  const save = async (profile: Profile, files: File[]) => {
    const docs = [...data.files]
    for (const file of files) {
      const doc = await saveFile(user, file, docs)
      if (doc) docs.push(doc)
    }
    requireCurrent(user)
    await api('/profile', 'PUT', { ...profile, onboarded: true })
    await refresh()
    requireCurrent(user)
    go(editing ? screen : 'explore')
    notify(editing ? tr('档案已更新') : tr('档案已确认，可以开始选校了'))
  }
  if (editing || !profile.onboarded)
    return (
      <Onboarding
        key={user.id}
        user={user}
        storedFiles={data.files}
        initial={profile}
        editing={editing}
        onSave={save}
        onExit={() => (editing ? setEditing(false) : void logout())}
      />
    )
  const ctx: Shared = {
    data,
    refresh,
    reloadCatalog: () => load(user),
    selected,
    edit,
    notify: (text) => {
      if (current(user)) notify(text)
    },
    go: (s, slug) => {
      if (current(user)) go(s, slug)
    },
    pick: (slug) => {
      if (current(user)) pick(slug)
    },
  }
  const views: Partial<Record<Screen, ComponentType<Shared>>> = {
    community: Community,
    skills: Coaching,
    home: Home,
    apps: Applications,
    docs: Documents,
    calendar: Calendar,
    offers: Offers,
    writer: Writer,
    memory: Memory,
    mail: InboxView,
    auto: Automation,
    interview: Interview,
    portal: Portal,
    explore: Explorer,
    favorites: Explorer,
    monitor: Explorer,
  }
  const View = views[screen]
  return (
    <div className="shell">
      <Navigation key={user.id} ctx={ctx} screen={screen} menu={menu} setMenu={setMenu} />
      <main className="stage" key={screen}>
        {View ? (
          <View {...ctx} />
        ) : (
          <section className="center">
            <Banner title={tr('账号与设置')} sub={user.email} />
            <div className="row between wrap language-settings">
              <div>
                <h2>{tr('界面语言')}</h2>
                <p>{tr('仅保存在这台设备上。')}</p>
              </div>
              <div className="row wrap">
                <button
                  className="secondary"
                  onClick={() => chooseLanguage(isEnglish() ? 'zh-CN' : 'en')}
                >
                  {isEnglish() ? '简体中文' : 'English'}
                </button>
                <LanguagePicker />
              </div>
            </div>
            <NebiusSettings notify={notify} />
            <AdvisorSettings key={user.id} {...ctx} />
            <h2>{tr('账号与资料')}</h2>
            <p>
              {tr(
                '档案、任务、文书及申请进度保存到当前服务。材料原件仅保留在导入时的浏览器或客户端，清除站点数据前请备份原件。',
              )}{' '}
            </p>
            <div className="row wrap">
              <button className="secondary" onClick={edit}>
                <UserRound />
                {tr('编辑档案')}{' '}
              </button>
              <Action
                notify={notify}
                run={async () => {
                  await load(user)
                  notify(tr('已刷新全部数据'))
                }}
                className="secondary"
              >
                <RefreshCw />
                {tr('刷新数据')}{' '}
              </Action>
              <Password
                onSuccess={() => {
                  renew((i) => i + 1)
                  notify(tr('密码已更新，其他会话和 Codex 授权已撤销'))
                }}
              />
              <button className="secondary" onClick={logout}>
                <LogOut />
                {tr('退出登录')}{' '}
              </button>
            </div>
            <GitHubConnection key={'github-' + user.id} user={user} />
            <Connections key={credentials} {...ctx} />
            <hr />
            <h2>
              <ShieldCheck />
              {tr('邀请制内测')}{' '}
            </h2>
            <p>
              {isEnglish()
                ? 'This web beta tracks your applications. Submission and payment stay with you.'
                : 'Web 测试版用于准备与跟踪申请，递交与付款由你本人完成。'}
            </p>
          </section>
        )}
      </main>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
