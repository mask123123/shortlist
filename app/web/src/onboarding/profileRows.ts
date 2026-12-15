import type { Field } from './extraction'

type Add = (key: Field, raw: string, excerpt: string) => void
type Experience = 'internships' | 'research' | 'awards'
type Section = 'skills' | Experience | 'personal' | 'education' | 'tests' | 'private' | 'other'

const personalDetails =
  /(?:证件|身份证|护照|出生日期|家庭住址|详细地址|现居地址|联系地址|邮寄地址|电话|邮政编码|邮编|地址|手机|联系方式|微信号|密码|口令|授权码|账户|银行账号|验证码|准考证|考生编号|student id|candidate (?:id|number)|passport|date of birth|password|address\s*:|phone\s*:|mobile\s*:|tel\s*:|fax\s*:|contact details|registration number|api[-_ ]?key|access[-_ ]?token)/i
export const thirdParty =
  /(?:父亲|母亲|家长|家庭成员|家庭信息|家庭情况|家庭关系|家庭资料|家庭背景|父母|亲属|紧急联系|监护人|推荐人|推荐老师|推荐信|联系人姓名|家属|兄弟姐妹|referee|emergency contact|parental|family (?:details|information|members?)|references?\s*:)/i
const longID =
  /\d{10,}[Xx]?|\b1\d\d[- ]\d{4}[- ]\d{4}\b|(?:^|\s)(?:sk-|ghp_|github_pat_)[a-z0-9_-]{12,}/i

export function privateValue(value: string, key: Field) {
  if (personalDetails.test(value) || thirdParty.test(value)) return true
  if (key === 'email') return false
  return longID.test(value) || /@|https?:\/\//i.test(value)
}
const expHeaders: Record<Experience, RegExp> = {
  internships:
    /^(?:(?:relevant |selected )?(?:(?:professional|work|business|employment|internship|industry|career|practical)(?: and (?:work|internship|professional))? )?(?:experience|experiences|history)|internships?|employment|(?:工作|实习)(?:和|与|、|及)?(?:实习|工作)?(?:经历|经验|情况|背景|信息)?)$/i,
  research:
    /^(?:(?:selected |relevant )?(?:research|academic|course|project|technical|personal|competition)(?: and (?:projects?|research|academic))?(?: experiences?| projects?| works?| activities)?|projects?|科研(?:与项目|活动|经历|项目|情况|经验|成果)?|学术(?:研究|项目|经历)|项目(?:经历|经验|实践))$/i,
  awards:
    /^(?:(?:selected |academic )?(?:honou?rs?|awards?|scholarships?|competitions?)(?: and (?:awards?|honou?rs?|scholarships?|achievements?|competitions?))?|奖项|奖学金|荣誉奖项|获奖(?:经历|情况|证书)?|荣誉与获奖|竞赛与获奖)$/i,
}
function section(line: string): Section | undefined {
  if (line.length > 130) return
  const title = line
    .replace(/^\s*(?:第?[一二三四五六七八九十\d]+[.、)部分 ]+|part\s+[a-z\d]+[:. ]+)\s*/i, '')
    .replace(/[（(].*$/, '')
    .replace(/\s*[:：]\s*$/, '')
    .replace(/\s*[&/]\s*/g, ' and ')
    .replace(/\s+/g, ' ')
    .trim()
  if (
    thirdParty.test(title) ||
    /^(?:family|references?|recommendations?|家庭信息|家庭背景|家庭资料|推荐资料)/i.test(title)
  )
    return 'private'
  if (
    /^(?:个人(?:信息|资料|基本情况)|基本(?:资料|情况|信息)|personal (?:details|information))$/i.test(
      title,
    )
  )
    return 'personal'
  if (
    /^(?:教育(?:背景|经历|信息|情况)|就读信息|本科(?:阶段|信息|教育|情况)|education(?:al background| background| history)?|academic background)$/i.test(
      title,
    )
  )
    return 'education'
  if (
    /^(?:语言(?:考试|成绩|能力|情况)|标准化考试|考试(?:情况|信息|成绩)|test scores?|language proficiency|examinations?)$/i.test(
      title,
    )
  )
    return 'tests'
  // Subject-specific headings are common between awards and employment.
  // Restrict the prefix to short titles so "Built ... projects" remains a bullet.
  if (
    /^(?:(?:[A-Z][A-Za-z0-9.+-]{0,22}|and|of|in) ){1,5}(?:Projects|PROJECTS)$/.test(title) ||
    /^(?:mathematical|mathematics|maths?) modell?ing(?: competitions?| contests?)?$/i.test(title)
  )
    return 'research'
  for (const [key, re] of Object.entries(expHeaders)) if (re.test(title)) return key as Experience
  if (
    /^(?:(?:technical |professional |computer |it |language |languages? and technical |additional )?skills?(?: and (?:interests|certifications|languages|tools|abilities|technical skills))?|技能(?:与工具)?|专业技能|语言与技能|个人技能)$/i.test(
      title,
    )
  )
    return 'skills'
  if (
    /^(?:(?:technical |additional |it |other |language |computer )?skills?(?: and interests)?|additional information|languages?|personal interests?|extracurricular(?: activities| experiences?)?|leadership(?:(?: and)? (?:experiences?|activities|positions?|roles?|service|volunteering))?|volunteer(?: activities| experiences?)?|community service|certif(?:icates?|ications?)|publications?|personal summary|其他(?:信息|说明)?|技能|语言与技能|课外活动|兴趣爱好|社团经历|志愿活动|申请意向|申请计划|个人陈述|签名)$/i.test(
      title,
    )
  )
    return 'other'
}

function institution(line: string) {
  // Only the institution heading. Exclude e.g. "university scholarship" or
  // the university of a referee listed at the end of the document.
  const school = line
    .replace(/\s*\([A-Z][A-Z0-9&.-]{1,15}\)(?=\s|,|$)/g, '')
    .split(
      /[|,;\t]|\s{2,}|\s+(?=(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+20\d\d|(?:\d{1,2}\/)?20\d\d)/i,
    )[0]
    .trim()
  if (
    /^(?=.{4,110}$)(?:[a-z][a-z .'’&-]* (?:University|College|Institute of Technology)|(?:[a-z][a-z .'’&-]* )?(?:University|Institute) of [a-z][a-z .'’&-]*)$/i.test(
      school,
    ) &&
    !/\b(?:major|degree|bachelor|gpa|visiting|exchange)\b/i.test(school)
  )
    return school
}

function cvEducation(line: string, add: Add) {
  const degree = line.match(
    /\b(Bachelor of (?:Commerce|Engineering|Business Administration|Arts|Science|Education|Economics|Management|Finance|Law|Technology|Mathematics)|B\.?(?:Sc|Com|BA|Eng|A)\b)(?:\s*(?:\(Hon(?:ou?rs|s)\.?\)\s*)?(?:in\s+|,\s*(?:major(?:ing)?\s*(?:in\s+)?)?)([a-z][a-z &'-]{2,85}?))?(?=\s{2,}|$|[\d,;()|\t])/i,
  )
  if (degree) {
    add('degree', degree[1], degree[1])
    if (
      degree[2] &&
      !/\b(?:grade|gpa|expected|class rank|ranking|graduation|sept?|aug|jun|july|may|oct)\b/i.test(
        degree[2],
      )
    )
      add('major', degree[2], degree[0])
  }
  const major = line.match(
    /\bmajor(?:ing)?(?:\s+in)?\s*[:=]\s*([a-z][a-z &'-]{2,85}?)(?=$|[,;()|\t]|\s{2,})/i,
  )
  if (major) add('major', major[1], major[0])
  const graduation = line.match(
    /(?:expected (?:graduation(?: date)?|completion)|graduation date)\s*[:=]?\s*([a-z]{3,9})\.?\s+(20\d\d)/i,
  )
  if (graduation) {
    const month =
      ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(
        graduation[1].slice(0, 3).toLowerCase(),
      ) + 1
    if (month) {
      add('graduation_year', graduation[2], graduation[0])
      add('graduation_month', String(month), graduation[0])
    }
  }
}

// Keep degree, GPA and dates in the same educational record. A second
// university may be a short exchange or summer school with its own dates.
function educationRows(lines: string[], add: Add) {
  const records: { school?: string; lines: string[] }[] = []
  for (const line of lines) {
    const school = institution(line)
    if (!records.length || school) records.push({ school, lines: [] })
    records.at(-1)!.lines.push(line)
  }
  const candidates = records
    .map((record) => {
      const text = record.lines.join('\n')
      const periods = Array.from(
        text.matchAll(
          /\b(0?[1-9]|1[0-2])\s*\/\s*(20\d\d)\s*[-~–—−]\s*(0?[1-9]|1[0-2])\s*\/\s*(20\d\d)\b/g,
        ),
      ).filter(([, startMonth, startYear, endMonth, endYear]) => {
        const duration = (+endYear - +startYear) * 12 + (+endMonth - +startMonth)
        return duration >= 30 && duration <= 84
      })
      const bachelor =
        /\b(?:bachelor|undergraduate|B\.(?:Sc|Com|BA|Eng|A)|BSc|BBA|BEng)\b|本科|学士/i.test(text)
      const visiting =
        /\b(?:exchange (?:student|program)|visiting student|summer (?:school|program|session)|study abroad)\b|交换生|暑校/i.test(
          text,
        )
      return { ...record, text, periods, bachelor, visiting }
    })
    .filter((r) => !r.visiting || r.bachelor)
  const selected = candidates.filter((r) => r.bachelor)
  const longTerm = candidates.filter((r) => r.school && r.periods.length)
  const pool = selected.length ? selected : longTerm.length ? longTerm : candidates
  if (pool.length !== 1) return []
  const record = pool[0]
  if (record.school) add('university', record.school, record.school)
  for (const line of record.lines) cvEducation(line, add)
  if (
    (record.school || record.bachelor) &&
    record.periods.length === 1 &&
    !/graduation|expected completion|毕业/i.test(record.text)
  ) {
    const [excerpt, , , month, year] = record.periods[0]
    add('graduation_year', year, excerpt)
    add('graduation_month', month, excerpt)
  }
  return record.lines
}

// Suppress entire third-party sections, including rows of plain 姓名 and 邮箱.
// Tab-separated rows retain their column positions so a skipped cell cannot
// accidentally supply a value for the next field.
export function profileRows(lines: string[], cv: boolean, add: Add) {
  let current: Section = 'personal'
  const result: string[] = []
  const education: string[] = []
  for (const row of lines) {
    const cells = row.split('\t')
    const filled = cells.map((c) => c.trim()).filter(Boolean)
    if (!filled.length) continue
    const heading = filled.length === 1 ? section(filled[0]) : undefined
    if (heading) {
      current = heading
      continue
    }
    if (thirdParty.test(row)) current = 'private'
    if (current === 'private') continue
    if (
      current === 'skills' ||
      current === 'internships' ||
      current === 'awards' ||
      current === 'research'
    ) {
      if (cv && !/ielts|雅思|toefl|托福|\bgre\b|gmat/i.test(row) && !privateValue(row, current)) {
        add(current, filled.join(' · '), row)
        continue
      }
    }
    const safe = row
      .split(/[;|]/)
      .filter((part) => !personalDetails.test(part))
      .join('|')
    if (!safe) continue
    if (current === 'education' && cv) education.push(safe)
    else result.push(safe)
  }
  if (education.length) result.push(...educationRows(education, add))
  return result
}
