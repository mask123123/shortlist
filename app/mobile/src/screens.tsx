import { useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Platform,
  Alert,
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  TextInput,
  View,
} from 'react-native'
import type { ReactNode } from 'react'
import Feather from '@expo/vector-icons/Feather'
import { useLanguage } from './Language'
import { calendarHeading, weekdays } from './i18n'
import {
  Unauthenticated,
  worldPageSize,
  type Client,
  type Sharing,
  type WorldSummary,
  type WorldPage,
} from './api'
import {
  type Application,
  type Content,
  type Event,
  type Offer,
  type Program,
  type Task,
  addDays,
  appDeadline,
  appName,
  byApplication,
  calendarWeeks,
  localPrograms,
  dateLabel,
  distinctEvents,
  eventTypes,
  programTitle,
  monthJump,
  ordered,
  presentation,
  progress,
  refStatus,
  offerLabel,
  offerDeadline,
  taskReview,
  school,
  short,
  stages,
} from './domain'
import {
  Action,
  Box,
  CampusHeader,
  Empty,
  IconAction,
  Item,
  Label,
  Note,
  Section,
  Segmented,
  theme as s,
  usePalette,
} from './ui'

export type Tab = 'today' | 'explore' | 'applications' | 'calendar' | 'offers'
export type Detail =
  | { kind: 'advisor' }
  | { kind: 'program'; slug: string }
  | { kind: 'application' | 'offer'; id: number }
  | { kind: 'task'; applicationId?: number; day?: string }
export type Context = {
  reset: (message: string) => void
  client: Pick<Client, 'worldSchools' | 'worldDegrees' | 'sharing' | 'advisor' | 'origin'>
  data: Content
  name: string
  today: string
  busy: boolean
  refreshing: boolean
  refresh: () => void
  navigate: (tab: Tab) => void
  detail: (value: Detail | null) => void
  update: (operation: (client: Client) => Promise<unknown>, notice: string) => Promise<boolean>
}
function Scroll({ ctx, children }: { ctx: Context; children: ReactNode }) {
  const c = usePalette()
  return (
    <ScrollView
      contentContainerStyle={s.pad}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={
        <RefreshControl
          enabled={!ctx.busy}
          tintColor={c.accent}
          refreshing={ctx.refreshing}
          onRefresh={ctx.refresh}
        />
      }
    >
      {children}
    </ScrollView>
  )
}
function TaskRow({ ctx, task }: { ctx: Context; task: Task }) {
  const { locale, catalog } = useLanguage()
  const c = usePalette()
  const due = task.due_date && !task.done && task.due_date < ctx.today
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: task.done, disabled: ctx.busy }}
      disabled={ctx.busy}
      style={[s.row, s.list, { borderColor: c.line }]}
      onPress={() =>
        void ctx.update(
          (api) => api.toggleTask(task.id, !task.done),
          task.done ? '已恢复待办' : '已完成待办',
        )
      }
    >
      <Feather
        name={task.done ? 'check-circle' : 'circle'}
        color={task.done ? c.good : c.accent}
        size={23}
      />
      <View style={s.flex}>
        <Label
          color={task.done ? 'muted' : 'ink'}
          style={{ fontWeight: '600', textDecorationLine: task.done ? 'line-through' : 'none' }}
        >
          {task.title}
        </Label>
        <Note>{appName(ctx.data, task.application_id, locale)}</Note>
        {task.needs_review && (
          <>
            <Note color="warn">{taskReview(task, locale)}</Note>
            {!!task.review_reason && <Note>{catalog(task.review_reason)}</Note>}
          </>
        )}
      </View>
      {!task.needs_review && task.due_date && (
        <View style={{ alignItems: 'flex-end' }}>
          <Note color={due ? 'warn' : 'muted'}>{dateLabel(task.due_date, ctx.today, locale)}</Note>
          {task.due_time && <Note>{task.due_time}</Note>}
        </View>
      )}
    </Pressable>
  )
}
function EventRow({ ctx, event }: { ctx: Context; event: Event }) {
  const { t, locale, catalog } = useLanguage()
  if (event.kind === 'task') {
    const task = ctx.data.tasks.find((t) => t.id === event.id)
    if (task) return <TaskRow ctx={ctx} task={task} />
  }
  return (
    <Item
      onPress={() => {
        if (event.kind === 'offer') ctx.detail({ kind: 'offer', id: event.id })
        else if (event.application_id) ctx.detail({ kind: 'application', id: event.application_id })
        else ctx.navigate('today')
      }}
    >
      {event.needs_review && (
        <Note color="warn">
          {t('日期待复核')} · {event.review_reason ? catalog(event.review_reason) : t('请核实日期来源')}
        </Note>
      )}
      <Note color={event.needs_review ? 'warn' : event.done ? 'good' : 'accent'}>
        {event.done ? t('已处理') + ' · ' : ''}
        {dateLabel(event.date, ctx.today, locale)} {event.time ?? ''} · {t(eventTypes[event.kind])}
      </Note>
      <Label style={s.subtitle}>
        {event.kind === 'recommender'
          ? ctx.data.recommenders.find((r) => r.id === event.id)?.name || event.title
          : appName(ctx.data, event.application_id, locale)}
      </Label>
      {event.kind === 'recommender' && <Note>{appName(ctx.data, event.application_id, locale)}</Note>}
    </Item>
  )
}

export function Today({ ctx }: { ctx: Context }) {
  const { t, count, day } = useLanguage()
  const [filter, set] = useState('today')
  const tasks = ordered(ctx.data.tasks)
  const now = tasks.filter((t) => !t.done && !t.needs_review && t.due_date && t.due_date <= ctx.today)
  const reviews =
    tasks.filter((t) => t.needs_review).length +
    ctx.data.applications.filter((a) => a.needs_review).length
  const pending = tasks.filter((t) => !t.done)
  const visible = filter === 'done' ? tasks.filter((t) => t.done) : filter === 'today' ? now : pending
  const dates = distinctEvents(ctx.data.events)
    .filter((e) => e.kind !== 'task' && e.date >= ctx.today)
    .slice(0, 4)
  return (
    <Scroll ctx={ctx}>
      <CampusHeader>
        <Label style={s.h2} numberOfLines={2}>
          {t('你好，')}
          {ctx.name}
        </Label>
        <Label style={{ fontSize: 14 }}>
          {now.length ? count('due', now.length) : t('今天没有到期待办')}
        </Label>
      </CampusHeader>
      <Action
        icon="message-circle"
        text={t('iMessage 顾问')}
        onPress={() => ctx.detail({ kind: 'advisor' })}
      />
      <View style={s.between}>
        <Note>
          {day(ctx.today)} · {t('北京时间')}
        </Note>
        <IconAction
          icon="plus"
          text={t('新建待办')}
          disabled={ctx.busy}
          onPress={() => ctx.detail({ kind: 'task', day: ctx.today })}
        />
      </View>
      {reviews > 0 && (
        <Action text={count('reviews', reviews)} small onPress={() => ctx.navigate('calendar')} />
      )}
      <Segmented
        choices={[
          ['today', t('今日') + ' ' + now.length],
          ['pending', t('全部待办') + ' ' + pending.length],
          ['done', t('已完成')],
        ]}
        value={filter}
        set={set}
      />
      <View>
        {visible.length ? (
          visible.map((task) => <TaskRow key={task.id} ctx={ctx} task={task} />)
        ) : (
          <Empty>
            {filter === 'today' ? t('可以查看全部待办，或点加号安排今天的任务。') : t('暂无对应任务。')}
          </Empty>
        )}
      </View>
      <Section
        text={t('近期截止')}
        action={<Action small text={t('日历')} onPress={() => ctx.navigate('calendar')} />}
      />
      <View>
        {dates.length ? (
          dates.map((e) => <EventRow key={e.kind + e.id} ctx={ctx} event={e} />)
        ) : (
          <Empty>{t('暂无已记录的申请、推荐信或录取截止日。')}</Empty>
        )}
      </View>
    </Scroll>
  )
}

function ProgramHeading({
  program,
  university,
  detail = false,
}: {
  program: Pick<Program, 'name' | 'name_zh'>
  university: string
  detail?: boolean
}) {
  const { locale } = useLanguage()
  const title = programTitle(program, locale)
  return (
    <View style={{ gap: 2, marginBottom: 4 }}>
      <Note color="accent">{university}</Note>
      <Label style={detail ? s.h2 : s.programTitle}>{title}</Label>
      {title !== program.name && <Note>{program.name}</Note>}
    </View>
  )
}

function Favorite({ p, ctx }: { p: Program; ctx: Context }) {
  const { locale } = useLanguage()
  return (
    <Bookmark
      ctx={ctx}
      slug={p.slug}
      saved={p.favorite}
      title={school(p, locale) + ' · ' + programTitle(p, locale)}
    />
  )
}
function Bookmark({
  ctx,
  slug,
  saved,
  title,
}: {
  ctx: Context
  slug: string
  saved: boolean
  title: string
}) {
  const { t } = useLanguage()
  return (
    <IconAction
      icon="bookmark"
      selected={saved}
      disabled={ctx.busy}
      text={t(saved ? '取消收藏' : '收藏') + ' ' + title}
      onPress={() =>
        void ctx.update((api) => api.favorite(slug, !saved), saved ? '已取消收藏' : '已收藏项目')
      }
    />
  )
}

export function Explore({ ctx }: { ctx: Context }) {
  const { t, locale, day, count } = useLanguage()
  const c = usePalette()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [worldQuery, setWorldQuery] = useState('')
  const [savedQuery, setSavedQuery] = useState('')
  const global = filter === 'world'
  const search = global ? setWorldQuery : filter === 'saved' ? setSavedQuery : setQuery
  const value = global ? worldQuery : filter === 'saved' ? savedQuery : query
  const programs = ctx.data.programs
  const list = useMemo(
    () => (global ? [] : localPrograms(programs, filter === 'saved', value)),
    [programs, filter, value, global],
  )
  return (
    <View style={s.flex}>
      <View style={[s.pad, { paddingBottom: 4 }]}>
        <View style={[s.row, { backgroundColor: c.bg, paddingHorizontal: 12, borderRadius: 12 }]}>
          <Feather name="search" size={18} color={c.muted} />
          <TextInput
            accessibilityLabel={t('搜索院校或项目')}
            value={value}
            onChangeText={search}
            maxLength={global ? 120 : undefined}
            style={[s.flex, { color: c.ink, fontSize: 16, minHeight: 46 }]}
            autoCorrect={false}
            autoCapitalize="none"
            placeholder={t(global ? '搜索全球院校、项目或学位' : '院校、专业或英文简称')}
            placeholderTextColor={c.muted}
            returnKeyType="search"
          />
          {!!value && <IconAction text={t('清空搜索')} icon="x" onPress={() => search('')} />}
        </View>
        <Segmented
          choices={[
            ['all', t('港新项目')],
            ['world', t('QS 前 100')],
            ['saved', t('我的收藏') + ' ' + programs.filter((p) => p.favorite).length],
          ]}
          value={filter}
          set={setFilter}
        />
        {!global && (
          <Note>
            {count('programs', list.length)} · {t('点击书签可收藏或取消')}
          </Note>
        )}
      </View>
      {global ? (
        <WorldDirectory ctx={ctx} query={worldQuery} clear={() => setWorldQuery('')} />
      ) : (
        <FlatList
          keyExtractor={(p) => p.slug}
          contentContainerStyle={s.pad}
          data={list}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onRefresh={ctx.refresh}
          refreshing={ctx.refreshing}
          ListEmptyComponent={
            <Empty>{value ? t('没有匹配项目，试试学校简称。') : t('没有符合条件的项目。')}</Empty>
          }
          renderItem={({ item: p }) => (
            <View style={[s.row, s.list, { borderColor: c.line }]}>
              <Pressable
                style={s.flex}
                accessibilityRole="button"
                onPress={() => ctx.detail({ kind: 'program', slug: p.slug })}
              >
                <ProgramHeading
                  program={p}
                  university={[short(p), school(p, locale), p.degree].filter(Boolean).join(' · ')}
                />
                {p.archived && <Note color="warn">{t('已归档')}</Note>}
                <Note>
                  {p.next_deadline ? t('下一轮截止') + ' ' + day(p.next_deadline) : t('截止日期待核实')}
                </Note>
              </Pressable>
              <Favorite p={p} ctx={ctx} />
            </View>
          )}
        />
      )}
    </View>
  )
}
function WorldDirectory({ ctx, query, clear }: { ctx: Context; query: string; clear: () => void }) {
  const { locale, t, count } = useLanguage()
  const c = usePalette()
  const { client, reset } = ctx
  const [summary, setSummary] = useState<WorldSummary>()
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const [browse, setBrowse] = useState(false)
  const [domain, setDomain] = useState('')
  useEffect(() => {
    let active = true
    setFailed(false)
    client
      .worldSchools()
      .then((result) => {
        if (active) setSummary(result)
      })
      .catch((error) => {
        if (!active) return
        if (error instanceof Unauthenticated) reset(error.message)
        else setFailed(true)
      })
    return () => {
      active = false
    }
  }, [client, reset, attempt])
  if (failed) return <WorldRetry retry={() => retry(attempt + 1)} />
  if (!summary)
    return <ActivityIndicator style={s.pad} accessibilityLabel={t('正在搜索项目…')} color={c.accent} />
  const selected = summary.schools.find((item) => item.domain === domain)
  const term = query.trim().toLowerCase()
  return (
    <>
      <View style={[s.pad, { paddingTop: 6, paddingBottom: 2 }]}>
        <View style={s.between}>
          <View style={s.flex}>
            <Note color="accent">
              QS {summary.edition} · {count('programs', summary.total)}
            </Note>
          </View>
          <Action
            small
            text={t(browse ? '全部项目' : '按院校筛选')}
            icon={browse ? 'list' : 'globe'}
            onPress={() => {
              clear()
              setDomain('')
              setBrowse(!browse)
            }}
          />
        </View>
        {selected && (
          <View style={s.between}>
            <Label style={s.flex}>{locale === 'en' ? selected.name : selected.zh}</Label>
            <IconAction icon="x" text={t('所有院校')} onPress={() => setDomain('')} />
          </View>
        )}
        <Note>{t('硕士目录部分收录，请以学校官网为准。')}</Note>
      </View>
      {browse ? (
        <FlatList
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={s.pad}
          data={summary.schools.filter((item) =>
            [item.name, item.zh, item.country, item.domain, String(item.rank)]
              .join(' ')
              .toLowerCase()
              .includes(term),
          )}
          keyExtractor={(item) => item.domain}
          ListEmptyComponent={<Empty>{t('没有匹配的院校。')}</Empty>}
          renderItem={({ item }) => (
            <View style={[s.row, s.list, { borderColor: c.line }]}>
              <Pressable
                style={s.flex}
                accessibilityRole="button"
                onPress={() => {
                  clear()
                  setDomain(item.domain)
                  setBrowse(false)
                }}
              >
                <Label>{locale === 'en' ? item.name : item.zh}</Label>
                <Note color="accent">
                  QS #{item.rank} · {count('programs', item.count)}
                </Note>
              </Pressable>
              <IconAction
                text={t('查看官网') + ' ' + item.name}
                icon="external-link"
                onPress={() => openOfficial(item.url, t)}
              />
            </View>
          )}
        />
      ) : (
        <WorldResults
          key={domain + ':' + query}
          ctx={ctx}
          summary={summary}
          query={query}
          domain={domain}
        />
      )}
    </>
  )
}

function WorldRetry({ retry }: { retry: () => void }) {
  const { t } = useLanguage()
  return (
    <View style={s.pad}>
      <Note color="warn">{t('无法加载全球目录，请重试。')}</Note>
      <Action text={t('重试')} icon="refresh-cw" onPress={retry} />
    </View>
  )
}

function WorldResults({
  ctx,
  summary,
  query,
  domain,
}: {
  ctx: Context
  summary: WorldSummary
  query: string
  domain: string
}) {
  const { locale, t, day, count } = useLanguage()
  const c = usePalette()
  const { client, reset } = ctx
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<WorldPage>()
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const schools = useMemo(() => new Map(summary.schools.map((item) => [item.domain, item])), [summary])
  const saved = useMemo(
    () => new Set(ctx.data.programs.filter((item) => item.favorite).map((item) => item.slug)),
    [ctx.data.programs],
  )
  useEffect(() => {
    let active = true
    setFailed(false)
    setPage(undefined)
    const timer = setTimeout(
      () => {
        client
          .worldDegrees(query, offset, domain)
          .then((result) => {
            if (active) setPage(result)
          })
          .catch((error) => {
            if (!active) return
            if (error instanceof Unauthenticated) reset(error.message)
            else setFailed(true)
          })
      },
      query && !offset ? 250 : 0,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [client, reset, query, domain, offset, attempt])
  if (failed) return <WorldRetry retry={() => retry(attempt + 1)} />
  if (!page)
    return <ActivityIndicator style={s.pad} accessibilityLabel={t('正在搜索项目…')} color={c.accent} />
  return (
    <FlatList
      key={offset}
      contentContainerStyle={s.pad}
      data={page.items}
      keyExtractor={(item) => item.slug}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      ListHeaderComponent={
        <Note>
          {count('programs', page.total)} · {t('点击书签可收藏或取消')}
        </Note>
      }
      ListEmptyComponent={<Empty>{t('没有匹配的硕士项目。')}</Empty>}
      renderItem={({ item }) => {
        const school = schools.get(item.domain)
        const name = (locale === 'en' ? school?.name : school?.zh) || item.domain
        const title = name + ' · ' + programTitle(item, locale)
        return (
          <View style={[s.row, s.list, { borderColor: c.line }]}>
            <Pressable
              style={s.flex}
              accessibilityRole="link"
              accessibilityLabel={title + ' ' + t('查看官网')}
              onPress={() => openOfficial(item.url, t)}
            >
              <ProgramHeading
                program={item}
                university={[school && 'QS #' + school.rank, name, item.degree]
                  .filter(Boolean)
                  .join(' · ')}
              />
              <View style={[s.row, s.wrap]}>
                <Feather name="external-link" size={14} color={c.accent} />
                <Note color="accent">{t('查看官网')}</Note>
                {item.fetched && (
                  <Note>
                    {t('收录日期')} {day(item.fetched)}
                  </Note>
                )}
              </View>
            </Pressable>
            <Bookmark ctx={ctx} slug={item.slug} saved={saved.has(item.slug)} title={title} />
          </View>
        )
      }}
      ListFooterComponent={
        page.total > worldPageSize || offset > 0 ? (
          <View style={s.between}>
            <Action
              small
              text={t('上一页')}
              disabled={!offset}
              onPress={() => setOffset(offset - worldPageSize)}
            />
            <Note>
              {1 + offset / worldPageSize} / {Math.ceil(page.total / worldPageSize)}
            </Note>
            <Action
              small
              text={t('下一页')}
              disabled={offset + worldPageSize >= page.total}
              onPress={() => setOffset(offset + worldPageSize)}
            />
          </View>
        ) : undefined
      }
    />
  )
}

function openOfficial(url: string, t: (key: string) => string) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error()
    Alert.alert(t('打开学校官网'), parsed.hostname, [
      { text: t('取消'), style: 'cancel' },
      {
        text: t('继续'),
        onPress: () =>
          void Linking.openURL(parsed.href).catch(() => Alert.alert(t('此设备无法打开链接。'))),
      },
    ])
  } catch {
    Alert.alert(t('暂时无法打开此地址，请从学校主页核对。'))
  }
}
function ProgramDetails({ ctx, p }: { ctx: Context; p: Program }) {
  const { t, locale, day, catalog } = useLanguage()
  const app = ctx.data.applications.find((a) => a.slug === p.slug)
  return (
    <>
      <View style={s.between}>
        <View style={s.flex}>
          <ProgramHeading program={p} university={school(p, locale)} detail />
        </View>
        <Favorite p={p} ctx={ctx} />
      </View>
      {!!p.qs_rank && (
        <Note color="accent">
          QS #{p.qs_rank} · {p.degree}
        </Note>
      )}
      {p.archived && <Note color="warn">{t('已归档')}</Note>}
      <Box>
        <Note>{t('下一轮申请截止')}</Note>
        <Label style={s.subtitle}>{p.next_deadline ? day(p.next_deadline) : t('待核实')}</Label>
        <Note>{t('学费')}</Note>
        <Label>{p.tuition_text ? catalog(p.tuition_text) : t('待核实')}</Label>
        <Note>{t('语言要求')}</Note>
        <Label>{p.english_policy ? catalog(p.english_policy) : t('待核实')}</Label>
      </Box>
      <Note>{t('信息可能随入学季更新，请核对官网原文。')}</Note>
      <Action icon="external-link" text={t('查看官网')} onPress={() => openOfficial(p.url, t)} />
      <Action
        primary
        icon={app ? 'folder' : 'plus'}
        text={app ? t('查看申请记录') : t('加入我的申请')}
        disabled={ctx.busy}
        onPress={() => {
          if (app) ctx.detail({ kind: 'application', id: app.id })
          else void ctx.update((api) => api.addApplication(p.slug), '已建立申请记录')
        }}
      />
      <Section text={t('档案匹配')} />
      {p.match.checks.map((check, i) => (
        <Label
          key={i}
          color={
            check.status === 'pass'
              ? 'good'
              : check.status === 'warning' || check.status === 'fail'
                ? 'warn'
                : 'muted'
          }
        >
          {catalog(check.message)}
        </Label>
      ))}
      <Note>{t('匹配结果供筛选参考，不能代替学校录取决定。')}</Note>
    </>
  )
}

export function Applications({ ctx }: { ctx: Context }) {
  const { t, count, locale } = useLanguage()
  return (
    <Scroll ctx={ctx}>
      <Note>
        {count('applications', ctx.data.applications.length)} · {t('点击查看独立进度')}
      </Note>
      <View>
        {ctx.data.applications.map((a) => (
          <Item key={a.id} onPress={() => ctx.detail({ kind: 'application', id: a.id })}>
            <Note color="accent">{t(stages[a.status] || a.status)}</Note>
            <Label style={s.subtitle}>{appName(ctx.data, a.id, locale)}</Label>
            {!!byApplication(ctx.data, a.id) && <Label>{byApplication(ctx.data, a.id)?.name}</Label>}
            <Note color={a.needs_review ? 'warn' : 'muted'}>
              {appDeadline(a, locale)} · {count('tasks', a.tasks.filter((task) => !task.done).length)}
            </Note>
          </Item>
        ))}
      </View>
      {!ctx.data.applications.length && <Empty>{t('还没有申请记录，可先在选校中添加项目。')}</Empty>}
      <Action text={t('浏览项目')} icon="compass" onPress={() => ctx.navigate('explore')} />
    </Scroll>
  )
}
function ApplicationDetails({ ctx, a }: { ctx: Context; a: Application }) {
  const { t, locale, catalog } = useLanguage()
  const c = usePalette()
  const program = byApplication(ctx.data, a.id)
  const refs = ctx.data.recommenders.filter((r) => r.application_id === a.id)
  const offers = ctx.data.offers.filter((o) => o.application_id === a.id)
  return (
    <>
      <Label style={s.h2}>{appName(ctx.data, a.id, locale)}</Label>
      {program ? <Label>{program.name}</Label> : <Note>{t('个人补录项目 · 未纳入官网核验目录')}</Note>}
      <Note color={a.needs_review ? 'warn' : 'muted'}>
        {a.application_number ? t('编号') + ' ' + a.application_number + ' · ' : ''}
        {appDeadline(a, locale)}
      </Note>
      {a.needs_review && (
        <Note>
          {!!a.review_reason && catalog(a.review_reason)} {t('请在桌面端核对后确认日期。')}
        </Note>
      )}
      <Section text={t('跟踪阶段')} />
      <Note>{t('只更新个人记录，不会递交申请、缴费或向学校回复。')}</Note>
      <View style={s.wrap}>
        {Object.entries(stages).map(([code, name]) => (
          <Pressable
            key={code}
            accessibilityRole="button"
            accessibilityState={{ selected: code === a.status }}
            disabled={ctx.busy || code === a.status}
            style={{
              backgroundColor: code === a.status ? c.tint : c.bg,
              padding: 12,
              borderRadius: 12,
            }}
            onPress={() =>
              Alert.alert(
                locale === 'en'
                  ? 'Change stage to “' + t(name) + '”?'
                  : '将跟踪阶段改为「' + name + '」？',
                t('其余独立进度不变。'),
                [
                  { text: t('取消'), style: 'cancel' },
                  {
                    text: t('更新记录'),
                    onPress: () => void ctx.update((api) => api.stage(a.id, code), '已更新跟踪阶段'),
                  },
                ],
              )
            }
          >
            <Label color={code === a.status ? 'accent' : 'muted'}>{t(name)}</Label>
          </Pressable>
        ))}
      </View>
      <Box>
        {Object.entries(progress).map(([key, name]) => (
          <View style={s.between} key={key}>
            <Label>{t(name)}</Label>
            <Label color="muted">
              {t(presentation[key][String(a[key as keyof Application])] || '未记录')}
            </Label>
          </View>
        ))}
      </Box>
      <Section text={t('推荐报告')} />
      <Note>
        {t('校方已收')} {refs.filter((r) => r.status === 'received').length} / {refs.length}
      </Note>
      {refs.map((r) => (
        <View style={s.between} key={r.id}>
          <Label>{r.name}</Label>
          <Label>{t(refStatus[r.status] || '未记录')}</Label>
        </View>
      ))}
      {offers.map((o) => (
        <Item key={o.id} onPress={() => ctx.detail({ kind: 'offer', id: o.id })}>
          <Label color="accent">{offerLabel(o, locale)}</Label>
        </Item>
      ))}
      <Section
        text={t('项目待办')}
        action={
          <Action
            small
            icon="plus"
            text={t('新增')}
            disabled={ctx.busy}
            onPress={() => ctx.detail({ kind: 'task', applicationId: a.id })}
          />
        }
      />
      {ordered(a.tasks).map((t) => (
        <TaskRow key={t.id} task={t} ctx={ctx} />
      ))}
      {program && (
        <Action text={t('查看项目信息')} onPress={() => ctx.detail({ kind: 'program', slug: a.slug })} />
      )}
    </>
  )
}
export function Schedule({ ctx }: { ctx: Context }) {
  const { t, locale, day: formatDay, count, catalog } = useLanguage()
  const c = usePalette()
  const [date, setDate] = useState(ctx.today)
  const [month, all] = useState(true)
  const events = ctx.data.events.filter((e) => e.date.slice(0, 7) === date.slice(0, 7))
  const list = events.filter((e) => month || e.date === date)
  const reviewApps = ctx.data.applications.filter((app) => app.needs_review)
  const reviewTasks = ctx.data.tasks.filter((task) => task.needs_review)
  const jump = (n: number) => {
    setDate(monthJump(date, n))
    all(true)
  }
  return (
    <Scroll ctx={ctx}>
      <View style={s.between}>
        <IconAction text={t('上个月')} icon="chevron-left" onPress={() => jump(-1)} />
        <Label style={s.h2}>{calendarHeading(locale, date)}</Label>
        <IconAction text={t('下个月')} icon="chevron-right" onPress={() => jump(1)} />
      </View>
      <View>
        <View style={{ flexDirection: 'row' }}>
          {weekdays(locale).map((s) => (
            <View key={s} style={{ flex: 1, alignItems: 'center', paddingVertical: 5 }}>
              <Note>{s}</Note>
            </View>
          ))}
        </View>
        {calendarWeeks(date).map((week, i) => (
          <View key={i} style={{ flexDirection: 'row' }}>
            {week.map((day, j) => {
              const n = events.filter((e) => e.date === day).length
              const selected = day === date && !month
              return day ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={formatDay(day) + ' · ' + count('events', n)}
                  accessibilityState={{ selected }}
                  key={day}
                  onPress={() => {
                    setDate(day)
                    all(false)
                  }}
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: selected ? c.tint : c.paper,
                    borderRadius: 10,
                    minHeight: 46,
                  }}
                >
                  <Label
                    color={selected || day === ctx.today ? 'accent' : 'ink'}
                    style={{ fontWeight: day === ctx.today ? '700' : '400' }}
                  >
                    {Number(day.slice(-2))}
                  </Label>
                  <View
                    style={{
                      width: 5,
                      height: 5,
                      borderRadius: 3,
                      marginTop: 3,
                      backgroundColor: n ? c.accent : 'transparent',
                    }}
                  />
                </Pressable>
              ) : (
                <View style={{ flex: 1 }} key={j} />
              )
            })}
          </View>
        ))}
      </View>
      <View style={s.between}>
        <Action
          small
          text={t('今天')}
          onPress={() => {
            setDate(ctx.today)
            all(false)
          }}
        />
        <Note>{t('北京时间')}</Note>
        <Action small text={t('全部日程')} onPress={() => all(true)} />
      </View>
      {(reviewApps.length > 0 || reviewTasks.length > 0) && (
        <Box>
          <Label color="warn" style={s.subtitle}>
            {t('日期待复核 · 全部月份')}
          </Label>
          <Note>{t('失效的官网日期已暂停提醒。请在桌面端核对并确认。')}</Note>
          {reviewApps.map((app) => (
            <Item key={app.id} onPress={() => ctx.detail({ kind: 'application', id: app.id })}>
              <Label>{appName(ctx.data, app.id, locale)}</Label>
              <Note color="warn">{appDeadline(app, locale)}</Note>
              {!!app.review_reason && <Note>{catalog(app.review_reason)}</Note>}
            </Item>
          ))}
          {reviewTasks.map((task) => (
            <TaskRow key={task.id} ctx={ctx} task={task} />
          ))}
        </Box>
      )}
      <Section
        text={month ? t('本月日程') : dateLabel(date, ctx.today, locale)}
        action={
          <IconAction
            text={t('新建待办')}
            icon="plus"
            onPress={() => ctx.detail({ kind: 'task', day: month ? undefined : date })}
          />
        }
      />
      <View>
        {list.length ? (
          list.map((e) => <EventRow key={e.kind + e.id} event={e} ctx={ctx} />)
        ) : (
          <Empty>{t('这段时间没有已记录的日程。')}</Empty>
        )}
      </View>
    </Scroll>
  )
}
export function Offers({ ctx }: { ctx: Context }) {
  const { t, locale } = useLanguage()
  const [filter, set] = useState('all')
  const list = ctx.data.offers
    .filter((o) => filter === 'all' || o.status === 'pending')
    .sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'))
  return (
    <Scroll ctx={ctx}>
      <Segmented
        value={filter}
        set={set}
        choices={[
          ['all', t('全部录取')],
          ['pending', t('待决定')],
        ]}
      />
      <View>
        {list.length ? (
          list.map((o) => (
            <Item key={o.id} onPress={() => ctx.detail({ kind: 'offer', id: o.id })}>
              <Note color={o.status === 'pending' ? 'accent' : 'muted'}>{offerLabel(o, locale)}</Note>
              <Label style={s.subtitle}>{appName(ctx.data, o.application_id, locale)}</Label>
              <Note>
                {t('接受截止')} · {offerDeadline(o, locale)}
              </Note>
            </Item>
          ))
        ) : (
          <Empty>
            {filter === 'all'
              ? t('在桌面端的申请详情中添加录取记录后，可在此查看。')
              : t('暂无待决定的录取。')}
          </Empty>
        )}
      </View>
    </Scroll>
  )
}
function OfferDetails({ ctx, o }: { ctx: Context; o: Offer }) {
  const { t, locale } = useLanguage()
  const program = byApplication(ctx.data, o.application_id)
  return (
    <>
      <Label style={s.h2}>{appName(ctx.data, o.application_id, locale)}</Label>
      {program && <Label>{program.name}</Label>}
      <Box>
        <Label color="accent">{offerLabel(o, locale)}</Label>
        <Note>{t('接受截止')}</Note>
        <Label style={s.subtitle}>{offerDeadline(o, locale)}</Label>
        <Note>{t('留位费')}</Note>
        <Label style={s.subtitle}>
          {o.deposit === null
            ? t('待核实')
            : (o.currency || t('币种待核')) +
              ' ' +
              Number(o.deposit).toLocaleString(locale, { maximumFractionDigits: 2 })}
        </Label>
      </Box>
      <Section text={t('录取条件')} />
      <Label>{o.conditions || t('未记录')}</Label>
      {!!o.notes && (
        <>
          <Section text={t('备注')} />
          <Label>{o.notes}</Label>
        </>
      )}
      <Note>{t('接受录取和缴费请在学校官方系统完成。')}</Note>
      <Action
        text={t('查看申请进度')}
        onPress={() => ctx.detail({ kind: 'application', id: o.application_id })}
      />
    </>
  )
}
function NewTask({ ctx, detail }: { ctx: Context; detail: Extract<Detail, { kind: 'task' }> }) {
  const { t, locale } = useLanguage()
  const c = usePalette()
  const [title, setTitle] = useState('')
  const [date, setDate] = useState(detail.day || '')
  const valid =
    !date ||
    (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && addDays(date, 0) === date)
  const id = detail.applicationId ?? null
  return (
    <>
      <Note>{appName(ctx.data, id, locale)}</Note>
      <Label style={s.subtitle}>{t('待办事项')}</Label>
      <TextInput
        autoFocus
        multiline
        maxLength={500}
        accessibilityLabel={t('待办事项')}
        value={title}
        onChangeText={setTitle}
        placeholder={t('例如，核对申请材料')}
        placeholderTextColor={c.muted}
        style={[s.input, { color: c.ink, borderColor: c.line, minHeight: 84, textAlignVertical: 'top' }]}
      />
      <Label style={s.subtitle}>{t('截止日期')}</Label>
      <TextInput
        accessibilityLabel={t('截止日期')}
        value={date}
        onChangeText={setDate}
        maxLength={10}
        placeholder={t('YYYY-MM-DD，选填')}
        placeholderTextColor={c.muted}
        style={[s.input, { color: c.ink, borderColor: c.line }]}
      />
      <View style={s.wrap}>
        <Action text={t('今天')} small onPress={() => setDate(ctx.today)} />
        <Action text={t('明天')} small onPress={() => setDate(addDays(ctx.today, 1))} />
        <Action text={t('不设日期')} small onPress={() => setDate('')} />
      </View>
      {!valid && <Note color="warn">{t('请按 YYYY-MM-DD 输入有效日期。')}</Note>}
      <Action
        primary
        text={t('保存待办')}
        disabled={ctx.busy || !title.trim() || !valid}
        onPress={async () => {
          const saved = await ctx.update((api) => api.addTask(title, id, date || null), '待办已保存')
          if (saved) ctx.detail(id ? { kind: 'application', id } : null)
        }}
      />
    </>
  )
}
function Advisor({ ctx }: { ctx: Context }) {
  const { client, reset, data } = ctx
  const { t, locale } = useLanguage()
  const [sharing, setSharing] = useState<Sharing>()
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState('')
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    setReply('')
    setSharing(undefined)
    setError(false)
    client.sharing().then(
      (value) => {
        if (active) setSharing(value)
      },
      (e) => {
        if (!active) return
        if (e instanceof Unauthenticated) reset(e.message)
        else setError(true)
      },
    )
    return () => {
      active = false
    }
  }, [client, reset, data])
  async function ask(command: 'START' | 'STATUS' | '进度') {
    setBusy(true)
    setReply('')
    setError(false)
    try {
      setReply((await client.advisor(command)).reply)
    } catch (e) {
      if (e instanceof Unauthenticated) reset(e.message)
      else setError(true)
    } finally {
      setBusy(false)
    }
  }
  function open(url: string) {
    void Linking.openURL(url).catch(() => Alert.alert(t('此设备无法打开链接。')))
  }
  const phone = sharing?.phone
  const prefs: Record<string, string> = {
    countries: '地区偏好',
    budget: '学费预算',
    fields: '申请方向',
    major: '本科专业',
    grades: '学业成绩',
    english: '语言成绩',
    intake: '入学季',
  }
  return (
    <>
      {sharing && (
        <Box>
          <Label style={s.h2}>{t(sharing.linked ? '已连接顾问' : '尚未绑定顾问')}</Label>
          {sharing.local && <Note>{t('本机联调，不发送真实消息。')}</Note>}
          {!!sharing.preferences.length && (
            <Note>{sharing.preferences.map((key) => t(prefs[key] || key)).join(' · ')}</Note>
          )}
          {!!sharing.programs.length && (
            <>
              <Note>{t(sharing.live ? '实时共享申请阶段' : '上次共享的进度快照')}</Note>
              {sharing.programs.map((slug) => {
                const app = data.applications.find((row) => row.slug === slug)
                return <Label key={slug}>{app ? appName(data, app.id, locale) : slug}</Label>
              })}
            </>
          )}
        </Box>
      )}
      {sharing?.local && sharing.linked && (
        <View style={s.wrap}>
          <Action text={t('START 选校')} disabled={busy} onPress={() => void ask('START')} />
          <Action
            text={t('STATUS 查进度')}
            disabled={busy}
            onPress={() => void ask(locale === 'en' ? 'STATUS' : '进度')}
          />
        </View>
      )}
      {sharing && !sharing.local && phone && /^\+[1-9]\d{6,14}$/.test(phone) && (
        <>
          <Note>{t('在信息里发送 LINK 绑定，START 选校，STATUS 查进度。')}</Note>
          {Platform.OS === 'ios' ? (
            <Action text={t('打开信息')} onPress={() => open('sms:' + phone)} />
          ) : (
            <Label>{phone}</Label>
          )}
        </>
      )}
      {(busy || (!sharing && !error)) && <ActivityIndicator />}
      {error && <Note color="warn">{t('顾问暂时不可用，请稍后重试。')}</Note>}
      {!!reply && (
        <Box>
          <Label>{reply}</Label>
        </Box>
      )}
      <Note>{t('用同一账号登录网页，在设置中绑定、选择共享内容或解除绑定。')}</Note>
      <Action
        icon="external-link"
        text={t('在网页管理共享')}
        onPress={() => open(client.origin + '/#settings')}
      />
    </>
  )
}

export function Details({ ctx, detail }: { ctx: Context; detail: Detail }) {
  const { t } = useLanguage()
  if (detail.kind === 'advisor') return <Advisor ctx={ctx} />
  if (detail.kind === 'task') return <NewTask detail={detail} ctx={ctx} />
  if (detail.kind === 'program') {
    const p = ctx.data.programs.find((row) => row.slug === detail.slug)
    if (p) return <ProgramDetails ctx={ctx} p={p} />
  } else if (detail.kind === 'application') {
    const a = ctx.data.applications.find((row) => row.id === detail.id)
    if (a) return <ApplicationDetails ctx={ctx} a={a} />
  } else {
    const o = ctx.data.offers.find((row) => row.id === detail.id)
    if (o) return <OfferDetails ctx={ctx} o={o} />
  }
  return <Empty>{t('记录已变化，请返回并刷新。')}</Empty>
}
