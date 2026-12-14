import assert from 'node:assert/strict'
import test from 'node:test'
import {
  calendarHeading,
  dayText,
  preferenceFrom,
  quantity,
  resolveLocale,
  translate,
  weekdays,
} from '../src/i18n.ts'
import {
  appDeadline,
  appName,
  dateLabel,
  eventTypes,
  offerDeadline,
  offerLabel,
  presentation,
  progress,
  refStatus,
  results,
  school,
  stages,
  taskReview,
} from '../src/domain.ts'
import { catalogEnglish } from '../src/catalogEnglish.ts'

test('Language defaults to device, explicit choices override and malformed preferences recover', () => {
  for (const tag of ['zh', 'zh-CN', 'zh_Hans_CN', 'zh-Hant-HK', 'ZH-tw']) {
    assert.equal(resolveLocale(preferenceFrom(null), tag), 'zh-CN')
    assert.equal(resolveLocale(preferenceFrom('en'), tag), 'en')
  }
  for (const tag of ['en-GB', 'fr-FR', 'zhx', '']) {
    assert.equal(resolveLocale(preferenceFrom('auto'), tag), 'en')
    assert.equal(resolveLocale(preferenceFrom('zh-CN'), tag), 'zh-CN')
    assert.equal(resolveLocale(preferenceFrom('broken'), tag), 'en')
  }
})

test('Calendar labels and deadlines preserve Beijing days, manual date review and verbal offer warnings', () => {
  assert.equal(dayText('en', '2028-02-29'), 'Feb 29, 2028')
  assert.equal(calendarHeading('en', '2028-01-01'), 'January 2028')
  assert.equal(weekdays('en')[0], 'Mon')
  assert.equal(dateLabel('2028-01-01', '2027-12-31', 'en'), 'Tomorrow')
  assert.equal(dateLabel('2028-01-02', '2027-12-31', 'en'), 'Jan 2, 2028')
  assert.equal(dateLabel('2028-01-03', '2028-01-01', 'en'), 'Jan 3')
  assert.equal(dateLabel(null, undefined, 'en'), 'No date')
  assert.equal(
    taskReview({ original_due_date: '2028-01-02', original_due_time: '13:00' }, 'en'),
    'Check date · Originally Jan 2, 2028 13:00',
  )
  assert.equal(appDeadline({ deadline: '2028-01-02' }, 'en'), 'Due Jan 2, 2028')
  const offer = { kind: 'verbal', status: 'review', deadline: '2028-01-02' }
  assert.equal(offerDeadline(offer, 'en'), 'Unverified · Originally Jan 2, 2028')
  assert.match(offerLabel(offer, 'en'), /Verbal offer/)
  assert.match(offerLabel(offer, 'zh-CN'), /口头录取/)
})
test('All progress codes keep their meaning in both languages, including singular and plural counts', () => {
  for (const labels of [
    eventTypes,
    stages,
    results,
    refStatus,
    progress,
    ...Object.values(presentation),
  ]) {
    for (const value of Object.values(labels)) {
      assert.equal(translate('zh-CN', value), value)
      assert.doesNotMatch(translate('en', value), /\p{Script=Han}/u)
    }
  }
  assert.equal(quantity('en', 'tasks', 1), '1 open task')
  assert.equal(quantity('en', 'tasks', 0), '0 open tasks')
  assert.equal(quantity('zh-CN', 'tasks', 2), '2 项待办')
  assert.equal(
    translate('en', '邮箱或密码错误，请重新输入。'),
    'Incorrect email or password. Please try again.',
  )
})
test('English program labels use official names without changing manually supplied text', () => {
  const p = { school: 'The University of Hong Kong', field: 'Finance', slug: 'finance' }
  const manual = { school_name: '香港大学', program_name: '草稿', id: 2 }
  const data = { programs: [p], applications: [{ slug: 'finance', id: 1 }, manual] }
  assert.equal(school(p, 'zh-CN'), '香港大学')
  assert.equal(appName(data, 1, 'en'), 'The University of Hong Kong · Finance')
  assert.equal(appName(data, 2, 'en'), '香港大学 · 草稿')
  assert.equal(appName(data, 1, 'zh-CN'), '香港大学 · 金融')
})
test('Known admission messages preserve qualification, exact scores, amounts and unknown future wording', () => {
  assert.equal(
    catalogEnglish('雅思总分 5，距要求 6.5 差 1.5 分。'),
    'IELTS overall 5 falls 1.5 short of the required 6.5.',
  )
  assert.equal(
    catalogEnglish('HKD 418,500（全程，拟定，待校方批准）'),
    'HKD 418,500 (full program, proposed, pending university approval)',
  )
  assert.match(
    catalogEnglish(
      'GRE 总分 301，距 320 差 19 分。GRE 写作要求 3.5，尚未填写。也可提交 GMAT，所列分数要求为 650。请另核考试版本及适用入学季。印度院校毕业生可另核 GATE 路径。',
    ),
    /GRE total 301 falls 19 short.*3.5.*650.*GATE/,
  )
  assert.equal(catalogEnglish('暂未公开的新政策。'), '暂未公开的新政策。')
  assert.equal(catalogEnglish('地区符合偏好。原文已变更。'), '地区符合偏好。原文已变更。')
})

test('QS navigation, school filters and status copy are localized', () => {
  for (const key of [
    'QS 前 100',
    '港新项目',
    '按院校筛选',
    '所有院校',
    '搜索全球院校、项目或学位',
    '收录日期',
    '没有匹配的院校。',
    '没有匹配的硕士项目。',
    '无法加载全球目录，请重试。',
    '硕士目录部分收录，请以学校官网为准。',
    '上一页',
    '下一页',
  ]) {
    assert.equal(translate('zh-CN', key), key)
    assert.doesNotMatch(translate('en', key), /\p{Script=Han}/u)
  }
})
