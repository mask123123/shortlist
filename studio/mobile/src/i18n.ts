export type Locale = 'zh-CN' | 'en'
export type LanguagePreference = 'auto' | Locale

export function preferenceFrom(value: unknown): LanguagePreference {
  return value === 'zh-CN' || value === 'en' ? value : 'auto'
}

export function resolveLocale(preference: LanguagePreference, languageTag: string): Locale {
  if (preference !== 'auto') return preference
  return /^zh(?:[-_]|$)/i.test(languageTag) ? 'zh-CN' : 'en'
}

// Only use these keys for product copy. Personal text stays in its original language.
const english: Record<string, string> = {
  语言: 'Language',
  跟随系统: 'System default',
  '已切换语言，但无法保存到此设备。':
    'Language changed for this session. Your device could not save it.',
  '请配置有效的 HTTPS 服务地址。': 'Set a valid HTTPS server address.',
  '请使用完整的标准服务地址。': 'Use the full server address.',
  '仅本机调试可以使用 HTTP。': 'HTTP is only available for local development.',
  '服务没有返回有效的登录会话。': 'The server did not return a valid session.',
  '请求路径无效。': 'Invalid request path.',
  '请重新登录。': 'Please sign in again.',
  '无法连接到 Atria，请检查网络及服务地址后重试。':
    'Could not connect to Atria. Check your connection and server address, then try again.',
  '服务地址已更改，请检查配置。': 'The server address has changed. Check your configuration.',
  '登录已失效，请重新登录。': 'Your session expired. Sign in again.',
  '请求过于频繁，请稍后重试。': 'Too many requests. Please try again later.',
  '邮箱或密码错误，请重新输入。': 'Incorrect email or password. Please try again.',
  '登录失败，请检查账号信息或稍后重试。':
    'Could not sign in. Check your account details or try again later.',
  '操作失败，请刷新后重试。': 'Something went wrong. Refresh and try again.',
  '无法读取服务响应，请稍后重试。': 'Could not read the server response. Try again later.',
  '账号校验失败，请重新登录。': 'Could not verify your account. Sign in again.',
  '请先在网页或桌面端完成首次建档，再登录手机端。':
    'Complete your profile on the web or desktop before signing in on mobile.',
  未找到该记录: 'Record not found.',
  请填写核对后的截止日期: 'Enter the verified deadline.',
  请同时填写核对后的截止日期: 'Enter the verified deadline as well.',
  今日: 'Today',
  选校: 'Explore',
  申请: 'Track',
  日历: 'Calendar',
  Offer: 'Offers',
  今日工作台: 'Today',
  选校中心: 'Programs',
  我的申请: 'Applications',
  申请日历: 'Calendar',
  'Offer 中心': 'Offers',
  申请详情: 'Application details',
  项目详情: 'Program details',
  录取详情: 'Offer details',
  新增待办: 'New task',
  '请检查网络连接后再试。': 'Check your connection and try again.',
  '未设置可用的安全服务地址。请联系内测管理员获取正确的安装包。':
    'No secure server is configured. Ask your beta administrator for the correct build.',
  '使用已完成建档的受邀账号登录，随时查看申请和待办。':
    'Sign in with your invited account to check your applications and tasks. Complete your profile on the web or desktop first.',
  邮箱: 'Email',
  密码: 'Password',
  输入账号密码: 'Enter your password',
  '正在登录…': 'Signing in…',
  登录: 'Sign in',
  服务地址: 'Server',
  '本机调试模式。实体设备请使用已配置 HTTPS 的内测版本。':
    'Local development mode. For physical devices, use a beta build configured for HTTPS.',
  '已保存，但未能刷新。': 'Saved, but refresh failed. ',
  '状态待核对，请先刷新。': 'Refresh to verify the latest status. ',
  '退出登录？': 'Sign out?',
  取消: 'Cancel',
  退出登录: 'Sign out',
  '本机已退出。网络异常，未能确认服务器会话是否已撤销。':
    'Signed out on this device. A network issue prevented confirmation that the server session was revoked.',
  同步中: 'Syncing',
  刷新: 'Refresh',
  重试: 'Retry',
  '正在读取申请记录…': 'Loading applications…',
  '未能读取申请记录，请重新连接。': 'Could not load applications. Please reconnect.',
  关闭详情: 'Close details',
  已恢复待办: 'Task reopened',
  已完成待办: 'Task completed',
  日期待复核: 'Check date',
  请核实日期来源: 'Check the source of this date',
  已处理: 'Done',
  '你好，': 'Hello, ',
  今天没有到期待办: 'No tasks due today',
  北京时间: 'Beijing time',
  新建待办: 'New task',
  全部待办: 'All tasks',
  已完成: 'Done',
  '可以查看全部待办，或点加号安排今天的任务。': 'View all tasks or tap + to add one for today.',
  '暂无对应任务。': 'No tasks to show.',
  近期截止: 'Coming up',
  '暂无已记录的申请、推荐信或录取截止日。':
    'No upcoming deadlines for applications, recommendations or offers.',
  取消收藏: 'Remove from saved',
  收藏: 'Save',
  已取消收藏: 'Program removed from saved',
  已收藏项目: 'Program saved',
  搜索院校或项目: 'Search universities or programs',
  '院校、专业或英文简称': 'University, field or abbreviation',
  清空搜索: 'Clear search',
  全部项目: 'All programs',
  港新项目: 'HK & SG',
  'QS 前 100': 'QS Top 100',
  '搜索全球院校、项目或学位': 'University, program or degree',
  '硕士目录部分收录，请以学校官网为准。':
    'Partial master’s listings. Verify details with the university.',
  上一页: 'Previous',
  下一页: 'Next',
  '正在搜索项目…': 'Searching programs…',
  '无法加载全球目录，请重试。': 'Could not load the global catalog. Try again.',
  '没有匹配的硕士项目。': 'No matching master’s listings.',
  按院校筛选: 'Filter by university',
  所有院校: 'All universities',
  '没有匹配的院校。': 'No matching universities.',
  收录日期: 'Retrieved',
  已归档: 'Archived',
  我的收藏: 'Saved',
  点击书签可收藏或取消: 'Tap the bookmark to save or remove',
  '没有匹配项目，试试学校简称。': 'No matches. Try a university abbreviation.',
  '没有符合条件的项目。': 'No matching programs.',
  下一轮截止: 'Next deadline',
  截止日期待核实: 'Deadline unverified',
  打开学校官网: 'Open university website?',
  继续: 'Continue',
  '此设备无法打开链接。': 'This device could not open the link.',
  '暂时无法打开此地址，请从学校主页核对。':
    'This address is unavailable. Check the university homepage.',
  下一轮申请截止: 'Next application deadline',
  待核实: 'Unverified',
  学费: 'Tuition',
  语言要求: 'Language requirements',
  '信息可能随入学季更新，请核对官网原文。':
    'Requirements can change by intake. Check the official site.',
  查看官网: 'Visit official site',
  查看申请记录: 'View application',
  加入我的申请: 'Add to applications',
  已建立申请记录: 'Application added',
  档案匹配: 'Profile match',
  '匹配结果供筛选参考，不能代替学校录取决定。':
    'Use these checks to shortlist programs. The university makes the admission decision.',
  点击查看独立进度: 'Tap to view progress',
  '还没有申请记录，可先在选校中添加项目。': 'No applications yet. Add a program from Explore.',
  浏览项目: 'Browse programs',
  '个人补录项目 · 未纳入官网核验目录': 'Manually added program · Outside the verified catalog',
  编号: 'Reference',
  '请在桌面端核对后确认日期。': 'Check and confirm this date on desktop.',
  跟踪阶段: 'Application stage',
  '只更新个人记录，不会递交申请、缴费或向学校回复。':
    'This updates your records only. It will not submit an application, make a payment or reply to the university.',
  '其余独立进度不变。': 'Other progress stays the same.',
  更新记录: 'Update',
  已更新跟踪阶段: 'Stage updated',
  未记录: 'Not recorded',
  推荐报告: 'Recommendations',
  校方已收: 'Received',
  项目待办: 'Program tasks',
  新增: 'Add',
  查看项目信息: 'View program',
  上个月: 'Previous month',
  下个月: 'Next month',
  今天: 'Today',
  明天: 'Tomorrow',
  全部日程: 'All events',
  '日期待复核 · 全部月份': 'Dates to review · All months',
  '失效的官网日期已暂停提醒。请在桌面端核对并确认。':
    'Reminders for outdated dates are paused. Review and confirm the dates on desktop.',
  本月日程: 'This month',
  '这段时间没有已记录的日程。': 'No events in this period.',
  全部录取: 'All offers',
  待决定: 'Pending',
  接受截止: 'Reply by',
  '在桌面端的申请详情中添加录取记录后，可在此查看。':
    'Add an offer in the application details on desktop to see it here.',
  '暂无待决定的录取。': 'No offers awaiting a decision.',
  留位费: 'Deposit',
  币种待核: 'Unverified currency',
  录取条件: 'Offer conditions',
  备注: 'Notes',
  '接受录取和缴费请在学校官方系统完成。':
    'Use the university portal to accept offers and make payments.',
  查看申请进度: 'View application progress',
  待办事项: 'Task',
  '例如，核对申请材料': 'For example, review application materials',
  截止日期: 'Due date',
  'YYYY-MM-DD，选填': 'YYYY-MM-DD (optional)',
  不设日期: 'Clear date',
  '请按 YYYY-MM-DD 输入有效日期。': 'Enter a valid date in YYYY-MM-DD format.',
  保存待办: 'Save task',
  待办已保存: 'Task saved',
  '记录已变化，请返回并刷新。': 'This record has changed. Go back and refresh.',
  草稿: 'Draft',
  准备中: 'Preparing',
  已提交: 'Submitted',
  面试中: 'Interviewing',
  已录取: 'Admitted',
  未录取: 'Unsuccessful',
  已撤回: 'Withdrawn',
  接受情况待核实: 'Acceptance unverified',
  已接受: 'Accepted',
  已放弃: 'Declined',
  已过期: 'Expired',
  有条件录取: 'Conditional offer',
  无条件录取: 'Unconditional offer',
  '口头录取 · 待正式信': 'Verbal offer · Awaiting letter',
  '正式录取 · 条件待核实': 'Formal offer · Check conditions',
  录取类型待核实: 'Offer type unverified',
  '待核实 · 原记录': 'Unverified · Originally',
  申请截止: 'Application deadline',
  录取回复截止: 'Offer response deadline',
  待办: 'Task',
  推荐信: 'Recommendation',
  关联申请: 'Linked application',
  个人待办: 'Personal task',
  截止: 'Due',
  截止日待确认: 'Deadline to confirm',
  '日期待复核 · 原定': 'Check date · Originally',
  未设日期: 'No date',
  未递交: 'Not submitted',
  已确认: 'Confirmed',
  待准备: 'To prepare',
  部分齐备: 'Partially ready',
  已齐备: 'Complete',
  待缴费: 'Payment due',
  已缴费: 'Paid',
  已豁免: 'Waived',
  暂无安排: 'Not scheduled',
  收到邀请: 'Invited',
  时间已定: 'Scheduled',
  待公布: 'Pending',
  候补: 'Waitlisted',
  申请递交: 'Submission',
  材料: 'Materials',
  申请费: 'Application fee',
  面试: 'Interview',
  申请结果: 'Decision',
  待邀请: 'To invite',
  已邀请: 'Invited',
}

export const translate = (locale: Locale, key: string) =>
  locale === 'en' && Object.prototype.hasOwnProperty.call(english, key) ? english[key] : key

const quantities = {
  due: ['今天和逾期的待办共 # 项', '# task due today or overdue', '# tasks due today or overdue'],
  reviews: ['# 项日期待复核 · 查看日历', '# date to check · Calendar', '# dates to check · Calendar'],
  tasks: ['# 项待办', '# open task', '# open tasks'],
  events: ['# 项', '# event', '# events'],
  programs: ['共 # 项', '# program', '# programs'],
  applications: ['共 # 份申请', '# application', '# applications'],
}
export function quantity(locale: Locale, kind: keyof typeof quantities, n: number) {
  return quantities[kind][locale === 'zh-CN' ? 0 : n === 1 ? 1 : 2].replace('#', String(n))
}

// API dates are calendar days in Beijing. Format in UTC to avoid shifting a day abroad.
export function dayText(locale: Locale, day: string, withYear = true) {
  if (locale === 'zh-CN') return day
  return new Intl.DateTimeFormat('en-US', {
    year: withYear ? 'numeric' : undefined,
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(day + 'T00:00:00Z'))
}
export function calendarHeading(locale: Locale, day: string) {
  if (locale === 'zh-CN') return day.slice(0, 4) + ' 年 ' + Number(day.slice(5, 7)) + ' 月'
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(day + 'T00:00:00Z'))
}
export const weekdays = (locale: Locale) =>
  locale === 'en' ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : Array.from('一二三四五六日')
