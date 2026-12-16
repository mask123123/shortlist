import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  TextInput,
  View,
  useColorScheme,
} from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { Image } from 'expo-image'
import { fetch as nativeFetch } from 'expo/fetch'
import Feather from '@expo/vector-icons/Feather'
import { LanguageButton, LanguageProvider, useLanguage } from './src/Language'
import { apiOrigin, connect, Unauthenticated, type Client } from './src/api'
import { beijingDate, type User, type Content } from './src/domain'
import {
  Action,
  CampusHeader,
  Colors,
  IconAction,
  Label,
  Note,
  dark,
  light,
  theme as s,
  usePalette,
  type Icon,
} from './src/ui'
import {
  Today,
  Explore,
  Applications,
  Schedule,
  Offers,
  Details,
  type Context,
  type Tab,
  type Detail,
} from './src/screens'

const tabs: [Tab, string, Icon][] = [
  ['today', '今日', 'check-circle'],
  ['explore', '选校', 'compass'],
  ['applications', '申请', 'folder'],
  ['calendar', '日历', 'calendar'],
  ['offers', 'Offer', 'award'],
]
const screens = {
  today: Today,
  explore: Explore,
  applications: Applications,
  calendar: Schedule,
  offers: Offers,
}
const titles = {
  today: '今日工作台',
  explore: '选校中心',
  applications: '我的申请',
  calendar: '申请日历',
  offers: 'Offer 中心',
}
const detailNames = {
  advisor: 'iMessage 顾问',
  application: '申请详情',
  program: '项目详情',
  offer: '录取详情',
  task: '新增待办',
}
function configuration() {
  try {
    const origin = apiOrigin(process.env.EXPO_PUBLIC_API_ORIGIN, __DEV__)
    return { origin, client: connect(origin, (url, init) => nativeFetch(url, init)) }
  } catch {
    return null
  }
}
const describe = (err: unknown) => (err instanceof Error ? err.message : '请检查网络连接后再试。')

export default function App() {
  return (
    <LanguageProvider>
      <Root />
    </LanguageProvider>
  )
}

function Brand() {
  return (
    <View style={s.row}>
      <Image
        source={require('./assets/icon.png')}
        accessible={false}
        style={{ width: 36, height: 36, borderRadius: 9 }}
      />
      <Label
        style={{
          fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
          fontSize: 34,
          lineHeight: 42,
          letterSpacing: -1,
        }}
        color="ink"
      >
        Shortlist
      </Label>
    </View>
  )
}

function Root() {
  const { t } = useLanguage()
  const isDark = useColorScheme() === 'dark'
  const [service] = useState(configuration)
  const [user, setUser] = useState<User | null>(null)
  const [notice, tell] = useState('')
  function reset(text: string) {
    setUser(null)
    tell(text)
  }
  return (
    <SafeAreaProvider>
      <Colors.Provider value={isDark ? dark : light}>
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
        <SafeAreaView style={[s.flex, { backgroundColor: isDark ? dark.paper : light.paper }]}>
          {!service ? (
            <View style={[s.pad, { marginTop: 40 }]}>
              <Brand />
              <LanguageButton />
              <Label>{t('未设置可用的安全服务地址。请联系内测管理员获取正确的安装包。')}</Label>
            </View>
          ) : !user ? (
            <Login service={service} previous={notice} success={setUser} />
          ) : (
            <Workspace key={user.id} user={user} client={service.client} reset={reset} />
          )}
        </SafeAreaView>
      </Colors.Provider>
    </SafeAreaProvider>
  )
}

function Login({
  success,
  service,
  previous,
}: {
  success: (user: User) => void
  service: NonNullable<ReturnType<typeof configuration>>
  previous: string
}) {
  const c = usePalette()
  const { t } = useLanguage()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(previous)
  const pass = useRef<React.ComponentRef<typeof TextInput>>(null)
  const inFlight = useRef(false)
  async function login() {
    if (!email.trim() || !password || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    const secret = password
    setPassword('')
    try {
      success(await service.client.login(email, secret))
    } catch (e) {
      setError(describe(e))
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }
  return (
    <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          s.pad,
          { maxWidth: 520, paddingTop: 20, flexGrow: 1, justifyContent: 'center' },
        ]}
      >
        <View style={{ alignItems: 'flex-end' }}>
          <LanguageButton />
        </View>
        <CampusHeader>
          <Brand />
        </CampusHeader>
        <Label>{t('使用已完成建档的受邀账号登录，随时查看申请和待办。')}</Label>
        <Label style={s.subtitle}>{t('邮箱')}</Label>
        <TextInput
          accessibilityLabel={t('邮箱')}
          style={[s.input, { borderColor: c.line, color: c.ink }]}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          editable={!busy}
          value={email}
          onChangeText={setEmail}
          placeholder="name@example.com"
          placeholderTextColor={c.muted}
          keyboardType="email-address"
          returnKeyType="next"
          onSubmitEditing={() => pass.current?.focus()}
        />
        <Label style={s.subtitle}>{t('密码')}</Label>
        <TextInput
          ref={pass}
          accessibilityLabel={t('密码')}
          style={[s.input, { borderColor: c.line, color: c.ink }]}
          secureTextEntry
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect={false}
          placeholderTextColor={c.muted}
          editable={!busy}
          value={password}
          maxLength={128}
          onChangeText={setPassword}
          placeholder={t('输入账号密码')}
          returnKeyType="go"
          onSubmitEditing={login}
        />
        {!!error && <Note color="warn">{t(error)}</Note>}
        <Action
          primary
          disabled={busy || !email.trim() || !password}
          text={t(busy ? '正在登录…' : '登录')}
          onPress={login}
        />
        <Note>
          {t('服务地址')} · {service.origin}
        </Note>
        {service.origin.startsWith('http:') && (
          <Note color="warn">{t('本机调试模式。实体设备请使用已配置 HTTPS 的内测版本。')}</Note>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

function Workspace({
  client,
  user,
  reset,
}: {
  client: Client
  user: User
  reset: (text: string) => void
}) {
  const c = usePalette()
  const { t, locale } = useLanguage()
  const [content, setContent] = useState<Content>()
  const [tab, setTab] = useState<Tab>('today')
  const [detail, setDetail] = useState<Detail | null>(null)
  const [busy, setBusy] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string[]>([])
  const [toast, setToast] = useState('')
  const [today, setToday] = useState(beijingDate)
  const [stale, setStale] = useState(false)
  const lock = useRef(false)
  const alive = useRef(true)
  const flash = useRef<ReturnType<typeof setTimeout> | null>(null)
  const run = useCallback(
    async (operation?: (client: Client) => Promise<unknown>, notice?: string) => {
      if (lock.current || !alive.current) return false
      lock.current = true
      setBusy(true)
      setRefreshing(!operation)
      setError([])
      setToast('')
      let changed = false
      try {
        if (operation) {
          await operation(client)
          changed = true
        }
        const data = await client.load()
        if (alive.current) {
          setContent(data)
          setToday(beijingDate())
          setStale(false)
          if (notice) {
            setToast(notice)
            if (flash.current) clearTimeout(flash.current)
            flash.current = setTimeout(() => setToast(''), 2300)
          }
        }
        return true
      } catch (e) {
        if (alive.current) {
          if (e instanceof Unauthenticated) reset(e.message)
          else {
            setStale(true)
            setError([
              changed ? '已保存，但未能刷新。' : operation ? '状态待核对，请先刷新。' : '',
              describe(e),
            ])
          }
        }
        return changed
      } finally {
        lock.current = false
        if (alive.current) {
          setBusy(false)
          setRefreshing(false)
        }
      }
    },
    [client, reset],
  )
  const initial = useRef(run)
  useEffect(() => {
    alive.current = true
    void initial.current()
    const timer = setInterval(() => setToday(beijingDate()), 60000)
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void initial.current()
    })
    return () => {
      alive.current = false
      sub.remove()
      clearInterval(timer)
      if (flash.current) clearTimeout(flash.current)
    }
  }, [])
  function logout() {
    Alert.alert(t('退出登录？'), user.email, [
      { text: t('取消'), style: 'cancel' },
      {
        text: t('退出登录'),
        style: 'destructive',
        onPress: async () => {
          if (lock.current) return
          lock.current = true
          setBusy(true)
          try {
            await client.logout()
            reset('')
          } catch {
            reset('本机已退出。网络异常，未能确认服务器会话是否已撤销。')
          }
        },
      },
    ])
  }
  const bar = (
    <View style={[s.between, { paddingHorizontal: 18, paddingVertical: 10 }]}>
      <Label style={locale === 'en' ? [s.title, { fontSize: 23, lineHeight: 30 }] : s.title}>
        {t(titles[tab])}
      </Label>
      <View style={[s.row, { gap: 2 }]}>
        <LanguageButton compact />
        {busy ? (
          <ActivityIndicator accessibilityLabel={t('同步中')} color={c.accent} />
        ) : (
          <IconAction text={t('刷新')} icon="refresh-cw" onPress={() => void run()} />
        )}
        <IconAction text={t('退出登录')} icon="log-out" disabled={busy} onPress={logout} />
      </View>
    </View>
  )
  const status = error.length ? (
    <View style={[s.between, { paddingHorizontal: 20, paddingVertical: 8, backgroundColor: c.tint }]}>
      <View style={s.flex}>
        <Note color="warn">{error.map(t).join('')}</Note>
      </View>
      <Action small text={t('重试')} disabled={busy} onPress={() => void run()} />
    </View>
  ) : toast ? (
    <View
      accessibilityLiveRegion="polite"
      style={{ paddingHorizontal: 20, paddingVertical: 8, backgroundColor: c.tint }}
    >
      <Note color="accent">{t(toast)}</Note>
    </View>
  ) : null
  if (!content)
    return (
      <>
        {bar}
        {status}
        <View style={s.pad}>
          <Label>{t(busy ? '正在读取申请记录…' : '未能读取申请记录，请重新连接。')}</Label>
        </View>
      </>
    )
  const ctx: Context = {
    client,
    reset,
    data: content,
    name: user.name || user.email.split('@')[0],
    today,
    busy: busy || stale,
    refreshing,
    refresh: () => void run(),
    navigate: setTab,
    detail: setDetail,
    update: run,
  }
  const Screen = screens[tab]
  const dismiss = () => setDetail(null)
  return (
    <>
      {bar}
      {!detail && status}
      <View style={s.flex}>
        <Screen ctx={ctx} />
      </View>
      <View
        style={{
          flexDirection: 'row',
          borderTopColor: c.line,
          borderTopWidth: 1,
          backgroundColor: c.glass,
          paddingVertical: 5,
        }}
      >
        {tabs.map(([id, title, icon]) => (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === id }}
            key={id}
            onPress={() => setTab(id)}
            style={{
              flex: 1,
              minHeight: 55,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 3,
            }}
          >
            <View
              style={{
                width: 46,
                height: 30,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 15,
                backgroundColor: tab === id ? c.tint : 'transparent',
              }}
            >
              <Feather name={icon} size={20} color={tab === id ? c.accent : c.muted} />
            </View>
            <Label
              style={[s.small, { fontWeight: tab === id ? '600' : '400', textAlign: 'center' }]}
              color={tab === id ? 'accent' : 'muted'}
            >
              {t(title)}
            </Label>
          </Pressable>
        ))}
      </View>
      {!!detail && (
        <Modal
          visible
          animationType="slide"
          presentationStyle="pageSheet"
          allowSwipeDismissal
          onRequestClose={dismiss}
        >
          <SafeAreaProvider>
            <SafeAreaView
              style={[s.flex, { backgroundColor: c.paper }]}
              edges={Platform.OS === 'ios' ? ['left', 'right', 'bottom'] : undefined}
            >
              <KeyboardAvoidingView
                style={s.flex}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
              >
                <View style={[s.between, { padding: 14 }]}>
                  <Label style={s.h2}>{t(detailNames[detail.kind])}</Label>
                  <IconAction icon="x" text={t('关闭详情')} onPress={dismiss} />
                </View>
                {status}
                <ScrollView
                  key={detail.kind}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={s.pad}
                >
                  <Details detail={detail} ctx={ctx} />
                </ScrollView>
              </KeyboardAvoidingView>
            </SafeAreaView>
          </SafeAreaProvider>
        </Modal>
      )}
    </>
  )
}
