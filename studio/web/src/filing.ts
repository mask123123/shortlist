import { t as tr } from './i18n'
import { readText, type LocalText } from './localText'
import type { Material } from './client'

export const labels = {
  PS: '个人陈述 PS',
  SOP: '目的陈述 SOP',
  CV: '简历 CV',
  RL: '推荐信 RL',
  Essay: '申请短文 Essay',
  RP: '研究计划 RP',
  Offer: '录取通知书 Offer',
  成绩与证书: '成绩与证书',
  语言与考试: '语言与考试',
  实习与科研: '实习与科研',
  证件与财务: '证件与财务',
  申请表格: '申请表格',
  其他材料: '其他材料',
} as const
export type FilingType = keyof typeof labels
export function typeLabel(type: string) {
  return Object.hasOwn(labels, type) ? tr(labels[type as FilingType]) : type
}
export function writingType(type: string) {
  return ['PS', 'SOP', 'CV', 'RL', 'Essay', 'RP'].includes(type)
}
export function destination(type: string) {
  return writingType(type) ? tr('文书工作室') : type === 'Offer' ? tr('Offer 中心') : tr('材料库')
}
export function isIgnoredPath(path: string) {
  return path
    .normalize('NFKC')
    .split(/[\\/]/)
    .some((part) => {
      const p = part.trim().toLowerCase()
      return (
        /^\.|^~\$|^__macosx$|^node_modules$|^desktop\.ini$|^thumbs\.db$|^__pycache__$/.test(p) ||
        /密码|口令|帳號|密钥|密鑰|凭据|憑據|账[号戶户]|帐[号戶户]|登[录入]信息|授权码|备份|備份|脚本/.test(
          p,
        ) ||
        /(?:^|[^a-z])(?:passwords?|passwds?|credentials?|accounts?|logins?|api[-_ ]?keys?|tokens?|private[-_ ]?key|secrets?|back[-_ ]?ups?|bak|scripts?|keychain|cookies?)(?:[^a-z]|$)/.test(
          p,
        ) ||
        /\.(?:sh|command|bat|vbs|cmd|ps1|py|js|mjs|cjs|jsx|ts|tsx|html?|exe|msi|dll|app|dmg|apk|jar|zip|rar|7z|tar|gz|slbak|pem|key|p12|pfx|env|old|tmp|docm|xlsm)(?:\.|$)/.test(
          p,
        ) ||
        /^(?:账号|帐号|accounts?|users?|key|登录|code|README)(?:\.|$)/i.test(p)
      )
    })
}

function hint(name: string): FilingType | undefined {
  const n = name
    .normalize('NFKC')
    .replace(/[._–—-]+/g, ' ')
    .trim()
  if (
    /面试(?:准备|笔记|题库|问题|复习|材料)|面经|interview (?:notes|questions|prep)|工作邀请|录用通知|拒信|拒绝录取|offer template|offer 样例|录取通知书样本|job offer|offer of employment|rejection|not admitted/i.test(
      n,
    )
  )
    return '其他材料'
  if (
    /预录取|录取通知|录取信|入学通知|入學通知|入学许可|入學許可|录取函|錄取|取錄|(?:^|[^a-z])offers?(?:[^a-z]|$)|admission ?(?:letter|notice|offer)|offer ?letter|(?:conditional|unconditional)offer|letter of (?:admission|acceptance)|conditional admission|acceptance letter/i.test(
      n,
    )
  )
    return 'Offer'
  if (
    /推荐[书信函]|推薦[書信函]|推荐人评语|(?:^|[^a-z])(?:rl|lor)(?:[^a-z]|$)|(?:reference|recommendation) ?letter|letter ?of ?(?:recommendation|reference)|academic reference/i.test(
      n,
    )
  )
    return 'RL'
  if (
    /目的陈述|读研目的|学习目的|申请目的|(?:^|[^a-z])sop(?:[^a-z]|$)|statement\s*of\s*purpose/i.test(n)
  )
    return 'SOP'
  if (
    /个人陈述|個人陳述|自述|动机信|(?:^|[^a-z])ps(?:[^a-z]|$)|personal\s*statement|motivation(?:al)? letter|letter of motivation/i.test(
      n,
    )
  )
    return 'PS'
  if (
    /研究计[划画]|研究計[劃畫]|研究提案|research proposal|research plan|(?:^|[^a-z])rp(?:[^a-z]|$)/i.test(
      n,
    )
  )
    return 'RP'
  if (/简历|簡歷|履历|résumé|curriculum\s*vitae|(?:^|[^a-z])(?:cv|resume)(?:[^a-z]|$)/i.test(n))
    return 'CV'
  if (/申请短文|小作文|補充文書|补充文书|(?:^|[^a-z])essays?(?:[^a-z]|$)/i.test(n)) return 'Essay'
  if (/语言|雅思|托福|ielts|toefl|(?:^|[^a-z])(?:gre|gmat|pte|cet)(?:[^a-z]|$)|test report/i.test(n))
    return '语言与考试'
  if (
    /成绩|成績|评分|transcript|gpa|academic record|ranking|grade|学籍|在读|学位|学历|毕业|排名|certificate|diploma/i.test(
      n,
    )
  )
    return '成绩与证书'
  if (
    /申请表|网申|背景[资調调表信]|(?:信息|资料)(?:收集|采集|登记|调查|汇总)?表|档案|profile|application form|questionnaire/i.test(
      n,
    )
  )
    return '申请表格'
  if (
    /实习|获奖|竞赛|科研|实践|工作证明|(?:^|[^a-z])intern(?:ship)?s?(?:[^a-z]|$)|award|prize|competition|employment/i.test(
      n,
    )
  )
    return '实习与科研'
}
export function sensitivePath(path: string) {
  return /身份证|身份證|护照|通行证|户口|证件|出生证明|签证|家庭|支付|财务|资金|财富|存款|银行|收入|缴费|付款|流水|保密|passport|identity|financial(?![-_ ]*(?:technology|engineering|mathematics|analytics|economics|markets?|management|services))|bank[-_ ]*statement|salary|payment|(?:^|[^a-z])(?:id|visa)(?:$|[^a-z])/i.test(
    path,
  )
}
export function inferType(path: string, text = ''): FilingType {
  const sections = path.normalize('NFKC').split(/[\\/]/)
  const name = sections.pop() || ''
  if (sensitivePath(path)) return '证件与财务'
  const explicit = hint(name)
  const top = text.slice(0, 3500)
  if (
    /拒绝录取|不予录取|unable to offer|not able to offer|not in a position to offer|cannot offer|unsuccessful application|regret to inform|offer of employment|job offer/i.test(
      top,
    )
  )
    return '其他材料'
  if (
    /(?:^|\n)[ \t#*]*(?:录取通知书|入学通知书|有条件录取|(?:un)?conditional offer|letter of (?:admission|offer)|offer of (?:admission|a place)|admission letter|provisional offer of admission)|(?:pleased|delighted|happy) to (?:offer you|inform you.{0,90}(?:admission|admitted))|已被.{0,60}录取/i.test(
      top,
    )
  )
    return 'Offer'
  if (explicit) return explicit
  if (
    /(?:^|\n)[ \t#*]*(?:letter of recommendation|reference letter|推荐信)|(?:strongly|pleased to|happy to|writing to) recommend (?:\w|[\u4e00-\u9fff])/i.test(
      top,
    )
  )
    return 'RL'
  const heading = top
    .split(/\r?\n/)
    .slice(0, 6)
    .map((line) => line.trim().slice(0, 95))
  for (const line of heading) {
    if (
      /^(?:[#* ]*)(?:statement of purpose|personal statement|curriculum vitae|résumé|resume\b|(?:ps|sop|cv|rl|lor)\b|research proposal|motivation letter|recommendation letter|个人陈述|目的陈述|研究计划|个人简历|推荐信|申请短文|academic transcript|成绩单|雅思成绩|ielts test report)/i.test(
        line,
      )
    ) {
      const found = hint(line)
      if (found) return found
    }
  }
  for (const segment of sections.reverse()) {
    const found = hint(segment)
    if (found) return found
  }
  if (
    /(?:^|\n)\s*(?:教育背景|education(?:al background)?|education history)\s*[:：]?\s*(?:\n|$)/i.test(
      top,
    ) &&
    /实习经历|工作经历|experience|skills/i.test(top)
  )
    return 'CV'
  return '其他材料'
}

export class IgnoredMaterial extends Error {}
const paths = new WeakMap<File, string>()
const readings = new WeakMap<File, Promise<LocalText & { type: FilingType }>>()
const picks = new WeakMap<File, FilingType>()
export function rememberPath(file: File, path: string) {
  if (paths.get(file) !== path) {
    paths.set(file, path)
    readings.delete(file)
  }
}
export function selectType(file: File, type: FilingType) {
  picks.set(file, type)
}
export function filePath(file: File) {
  return paths.get(file) || file.webkitRelativePath || file.name
}
export async function inspectFile(file: File) {
  const path = filePath(file)
  if (isIgnoredPath(path)) throw new IgnoredMaterial(tr('已跳过隐藏、脚本、凭据或备份文件。'))
  let reading = readings.get(file)
  if (!reading) {
    reading = (async () => {
      if (sensitivePath(path))
        return { text: '', note: tr('证件与财务材料不自动提取内容。'), type: '证件与财务' as const }
      const data = await readText(file)
      if (
        /(?:^|[\s,，;；|"'])(?:账号密码|(?:登录|邮箱|网申)?密码|口令|授权码|password|passwd|pwd|api[_ -]?key|client[_ -]?secret|access[_ -]?token)["']?(?:[ \t]{0,12}[:=：,，][ \t]{0,12}|[ \t]+)\S+/im.test(
          data.text,
        ) ||
        /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(data.text)
      ) {
        throw new IgnoredMaterial(tr('材料中可能含有凭据，已跳过。'))
      }
      return { ...data, type: inferType(path, data.text) }
    })()
    readings.set(file, reading)
  }
  return reading
}
export async function classifyFile(file: File): Promise<FilingType> {
  const reading = await inspectFile(file)
  return picks.get(file) || reading.type
}
export function uniqueMaterials(files: Material[]) {
  const seen = new Set<string>()
  return files.filter((doc) => {
    const id = doc.sha256 || String(doc.id)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

// Compute a digest only for same-sized originals, and never read unchecked files here.
export async function contentHash(file: File) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
}
export async function dedupeSelected<T>(rows: T[], fileOf: (row: T) => File | undefined) {
  const sizes = new Map<number, number>()
  for (const row of rows) {
    const file = fileOf(row)
    if (file) sizes.set(file.size, (sizes.get(file.size) || 0) + 1)
  }
  const hashes = new Set<string>()
  const kept: T[] = []
  for (const row of rows) {
    const file = fileOf(row)
    if (file && (sizes.get(file.size) || 0) > 1) {
      const hash = await contentHash(file)
      if (hashes.has(hash)) continue
      hashes.add(hash)
    }
    kept.push(row)
  }
  return kept
}
