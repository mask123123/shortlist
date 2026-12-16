import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addDays,
  beijingDate,
  calendarWeeks,
  contains,
  dateLabel,
  distinctEvents,
  monthJump,
  ordered,
  programTitle,
} from '../src/domain.ts'

test('Beijing midnight and cross-year date labels', () => {
  assert.equal(beijingDate(Date.parse('2027-12-31T15:59:59Z')), '2027-12-31')
  assert.equal(beijingDate(Date.parse('2027-12-31T16:00:00Z')), '2028-01-01')
  assert.equal(dateLabel('2028-01-01', '2027-12-31'), '明天')
  assert.equal(dateLabel('2028-01-02', '2027-12-31'), '2028 年 1 月 2 日')
  assert.equal(dateLabel(null), '未设日期')
})
test('Monday-first month boundaries and leap years', () => {
  assert.equal(monthJump('2027-12-31', 1), '2028-01-01')
  assert.equal(addDays('2028-03-01', -1), '2028-02-29')
  assert.equal(calendarWeeks('2028-02-07').flat().filter(Boolean).length, 29)
  assert.equal(calendarWeeks('2027-02-07').length, 4)
  assert.equal(calendarWeeks('2027-02-07')[0][0], '2027-02-01')
})
test('Prioritize open dated tasks, preserving source arrays', () => {
  const tasks = [
    { id: 0, done: true, due_date: '2027-03-01' },
    { id: 1, done: false },
    { id: 2, done: false, due_date: '2027-03-21' },
    { id: 3, done: false, due_date: '2027-03-21', due_time: '14:00' },
  ]
  assert.deepEqual(
    ordered(tasks).map((t) => t.id),
    [3, 2, 1, 0],
  )
  assert.equal(tasks[0].id, 0)
  assert.deepEqual(
    distinctEvents([
      { done: true, date: '2026-12-01' },
      { done: false, date: '2026-12-02' },
    ]).map((e) => e.date),
    ['2026-12-02'],
  )
})
test('Program search supports bilingual queries and acronyms', () => {
  const program = {
    school: 'The Hong Kong University of Science and Technology',
    slug: 'hkust-msba',
    name: 'Business Analytics',
    field: 'Business Analytics',
  }
  assert.ok(contains(program, 'HKUST 商业分析'))
  assert.ok(contains(program, '香港科技大学 msba'))
  assert.ok(!contains(program, '金融'))
})

test('Localized program titles use the exact degree name and keep the English source', () => {
  const p = {
    school: 'The Hong Kong University of Science and Technology',
    slug: 'hkust-msba',
    field: 'Business Analytics',
    name: 'MSc in Business Analytics',
    name_zh: '商业分析理学硕士',
  }
  assert.equal(programTitle(p, 'zh-CN'), '商业分析理学硕士')
  assert.equal(programTitle(p, 'en'), p.name)
  assert.equal(programTitle({ name: p.name }, 'zh-CN'), p.name)
  assert.equal(programTitle({ ...p, name_zh: ' ' }, 'zh-CN'), p.name)
  assert.ok(contains(p, 'HKUST 商业分析理学硕士'))
  assert.ok(contains(p, '香港科技大学 MSc'))
})

test('Original directory stays regional and saved QS degrees are searchable in either language', async () => {
  const { localPrograms, school, fieldName, short } = await import('../src/domain.ts')
  const regional = { slug: 'hk-1', school: 'University', field: 'Arts', name: 'Arts', favorite: true }
  const qs = {
    slug: 'qs-1',
    school: 'Example University',
    school_zh: '示例大学',
    domain: 'example.edu',
    degree: 'MA',
    qs_rank: 7,
    name: 'Humanities',
    name_zh: '人文学科文学硕士',
    field: 'Humanities',
    favorite: true,
  }
  const tracked = { ...qs, slug: 'qs-2', favorite: false }
  const rows = [regional, qs, tracked]
  assert.deepEqual(localPrograms(rows, false, ''), [regional])
  assert.deepEqual(localPrograms(rows, true, ''), [regional, qs])
  for (const q of ['示例大学 MA', 'example.edu', 'Example Humanities', '人文学科文学硕士'])
    assert.deepEqual(localPrograms(rows, true, q), [qs])
  assert.equal(school(qs, 'zh-CN'), '示例大学')
  assert.equal(school(qs, 'en'), 'Example University')
  assert.equal(short(qs), 'QS #7')
  assert.equal(fieldName(qs, 'en'), 'MA')
})
