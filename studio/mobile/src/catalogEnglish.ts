import { admissions } from './admissions.en.ts'

const tuitionBasis: Record<string, string> = {
  每学分: 'per credit',
  '每学年，全日制': 'per academic year, full-time',
  '全程，全日制': 'full program, full-time',
  全程: 'full program',
  '学院费用表未注明学年，须确认': 'confirm the academic year with the faculty',
  '全程，学院费用表未注明学年，须确认': 'full program, confirm the academic year with the faculty',
  '全程，非本地': 'full program, non-local students',
  '全程，非本地，待批准': 'full program, non-local students, pending approval',
  '全程，拟定，待校方批准': 'full program, proposed, pending university approval',
  '全程，最短修读年限，含 GST': 'full program, minimum study period, including GST',
  '8 月学费表，月份待核实': 'August fee schedule, confirm intake month',
  '8 月非 CMU 方向，月份待核实': 'August, non-CMU track, confirm intake month',
  '全程，含 GST，另收杂费': 'full program, including GST, miscellaneous fees extra',
  '全程，含 GST': 'full program, including GST',
}
const labels: Record<string, string> = {
  雅思总分: 'IELTS overall',
  雅思最低单项: 'Lowest IELTS section',
  托福旧制: 'TOEFL (previous scale)',
  托福新制: 'TOEFL (new scale)',
  'GRE 总分': 'GRE total',
  'GRE 写作': 'GRE writing',
  GMAT: 'GMAT',
  一等荣誉: 'First-class honours',
  二等甲级荣誉: 'Upper second-class honours',
  二等乙级荣誉: 'Lower second-class honours',
  二等荣誉: 'Second-class honours',
  三等荣誉: 'Third-class honours',
  普通学位: 'An ordinary degree',
}
// The API returns explanations in Chinese. Translate only complete known patterns,
// keeping scores, scales and provisional status as reported by the server.
const templates: [RegExp, string][] = [
  [/^你的均分为 ([\d.]+\/[\d.]+)。$/, 'Your average is $1.'],
  [
    /^平均成绩 ([A-F][+-]?)，达到常规成绩条件。$/,
    'Your $1 average meets the standard grade requirement.',
  ],
  [/^平均成绩 ([A-F][+-]?)，低于 B。$/, 'Your $1 average is below B.'],
  [/^全程学费在预算内，余量为 ([A-Z]{3} [\d.,]+)。$/, 'Total tuition is within budget, leaving $1.'],
  [/^全程学费超出预算 ([A-Z]{3} [\d.,]+)。$/, 'Total tuition is $1 over budget.'],
  [
    /^要求 ([\d.]+) 个月工作经验，尚未填写。$/,
    'Required work experience is $1 months. No experience entered.',
  ],
  [
    /^工作经验距 ([\d.]+) 个月的必要条件差 ([\d.]+) 个月。$/,
    'Your experience falls $2 months short of the required $1 months.',
  ],
  [
    /^工作经验距偏好的 ([\d.]+) 个月差 ([\d.]+) 个月，非硬性门槛。$/,
    'Your experience falls $2 months short of the preferred $1 months. This is a preference only.',
  ],
  [
    /^GRE 总分至少 ([\d.]+) 且写作至少 ([\d.]+)，或 GMAT 至少 ([\d.]+)。$/,
    'Minimum GRE total of $1 and writing of $2, or GMAT of $3.',
  ],
  [
    /^GRE 总分 ([\d.]+)、写作 ([\d.]+)，达到所列分数要求。$/,
    'Your GRE total of $1 and writing score of $2 meet the listed minimums.',
  ],
  [/^GMAT ([\d.]+)，达到所列分数要求。$/, 'Your GMAT score of $1 meets the listed minimum.'],
  [
    /^另一途径要求 GRE 总分至少 ([\d.]+) 且写作至少 ([\d.]+)。$/,
    'The other route requires a GRE total of at least $1 and writing of at least $2.',
  ],
  [/^也可提交 GMAT，所列分数要求为 ([\d.]+)。$/, 'You can also submit a GMAT score of $1 or higher.'],
]
const scoreTemplates: [RegExp, string][] = [
  [/^要求 ([\d.]+)，尚未填写。$/, ' requires $1. No score entered.'],
  [/^ ([\d.]+)，距(?:要求)? ([\d.]+) 差 ([\d.]+) 分。$/, ' $1 falls $3 short of the required $2.'],
  [/^ ([\d.]+)，达到 ([\d.]+) 的要求。$/, ' $1 meets the minimum of $2.'],
  [
    /^ ([\d.]+)，达到 ([\d.]+)，请另核考试日期和形式。$/,
    ' $1 meets the minimum of $2. Check the test date and format.',
  ],
  [
    /^门槛尚未核实，请核对考试日期与量表。$/,
    ' minimum is unverified. Check the test date and scoring scale.',
  ],
  [/^，达到常规成绩条件。$/, ' meets the standard grade requirement.'],
  [/^，低于二等荣誉。$/, ' falls below second-class honours.'],
]
function translateSentence(text: string) {
  if (Object.prototype.hasOwnProperty.call(admissions, text)) return admissions[text]
  for (const [pattern, replacement] of templates) {
    if (pattern.test(text)) return text.replace(pattern, replacement)
  }
  for (const [label, english] of Object.entries(labels)) {
    if (!text.startsWith(label)) continue
    const rest = text.slice(label.length)
    for (const [pattern, replacement] of scoreTemplates) {
      if (pattern.test(rest)) return english + rest.replace(pattern, replacement)
    }
  }
  return null
}

export function catalogEnglish(text: string): string {
  if (!text || !/[\u3400-\u9fff]/.test(text)) return text
  if (Object.prototype.hasOwnProperty.call(admissions, text)) return admissions[text]
  const tuition = /^((?:HKD|SGD) [\d.,]+)（([^（）]+)）$/.exec(text)
  if (tuition && Object.prototype.hasOwnProperty.call(tuitionBasis, tuition[2]))
    return tuition[1] + ' (' + tuitionBasis[tuition[2]] + ')'
  if (!text.endsWith('。')) return text
  const translated = text
    .slice(0, -1)
    .split('。')
    .map((part) => translateSentence(part + '。'))
  return translated.every(Boolean) ? translated.join(' ') : text
}
