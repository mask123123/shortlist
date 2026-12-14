// Personal applications can contain a full name or an abbreviation in either
// language. Match whole names only. A campus must never inherit a mark merely
// because its name starts with the name of another university.
type School = {
  en: string
  zh: string
  short: string
  mark: string
  aliases: string[]
}

const directory: School[] = [
  {
    en: 'Hong Kong Baptist University',
    zh: '香港浸会大学',
    short: 'HKBU',
    mark: 'hkbu.png',
    aliases: ['香港浸會大學', '港浸会', '港浸會'],
  },
  {
    en: 'City University of Hong Kong',
    zh: '香港城市大学',
    short: 'CityU',
    mark: 'cityu.ico',
    aliases: ['香港城市大學', 'CityUHK', '港城大'],
  },
  {
    en: 'The Chinese University of Hong Kong',
    zh: '香港中文大学',
    short: 'CUHK',
    mark: 'cuhk.png',
    aliases: ['香港中文大學', '港中文', '港中大'],
  },
  {
    en: 'The Chinese University of Hong Kong, Shenzhen',
    zh: '香港中文大学（深圳）',
    short: 'CUHK-SZ',
    mark: 'cuhk-sz.png',
    aliases: ['香港中文大學（深圳）', 'CUHK Shenzhen', '港中大（深圳）', '港中文（深圳）', '港中深'],
  },
  {
    en: 'The Hong Kong Polytechnic University',
    zh: '香港理工大学',
    short: 'PolyU',
    mark: 'polyu.ico',
    aliases: ['香港理工大學', '港理工', 'HKPolyU'],
  },
  {
    en: 'The Hong Kong University of Science and Technology',
    zh: '香港科技大学',
    short: 'HKUST',
    mark: 'hkust.ico',
    aliases: ['香港科技大學', '港科大'],
  },
  {
    en: 'The Hong Kong University of Science and Technology (Guangzhou)',
    zh: '香港科技大学（广州）',
    short: 'HKUST-GZ',
    mark: 'hkust-gz.png',
    aliases: [
      '香港科技大學（廣州）',
      'HKUST Guangzhou',
      '港科大（广州）',
      '港科大（廣州）',
      '港科广',
      '港科廣',
    ],
  },
  {
    en: 'The University of Hong Kong',
    zh: '香港大学',
    short: 'HKU',
    mark: 'hku.png',
    aliases: ['香港大學', '港大'],
  },
  {
    en: 'National University of Singapore',
    zh: '新加坡国立大学',
    short: 'NUS',
    mark: 'nus.png',
    aliases: ['新加坡國立大學', '新国立', '新國立'],
  },
  {
    en: 'Nanyang Technological University',
    zh: '南洋理工大学',
    short: 'NTU',
    mark: 'ntu.png',
    aliases: [
      '南洋理工大學',
      '南洋理工',
      '新加坡南洋理工大学',
      '新加坡南洋理工大學',
      'Nanyang Technological University, Singapore',
      'NTU Singapore',
    ],
  },
]

function key(name: string) {
  return name
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[\s().,·‐‑–—-]+/g, '')
}

const byName = new Map<string, School>()
for (const entry of directory) {
  for (const name of [entry.en, entry.zh, entry.short, ...entry.aliases]) byName.set(key(name), entry)
}

export function schoolInfo(name: string) {
  return byName.get(key(name))
}
