// These values must come from the transcript or the applicant. Never convert GPA to a letter grade.
export const gradeOptions: Record<string, string> = Object.fromEntries(
  ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F'].map((grade) => [grade, grade]),
)
export const honoursOptions: Record<string, string> = {
  first: '一等荣誉',
  upper_second: '二等甲级荣誉',
  lower_second: '二等乙级荣誉',
  second: '二等荣誉',
  third: '三等荣誉',
  ordinary: '普通学位',
}
export const classifications = {
  academic_grade: gradeOptions,
  honours: honoursOptions,
}
export function classification(key: string): Record<string, string> | undefined {
  if (key === 'academic_grade' || key === 'honours') return classifications[key]
}

export function readHonours(text: string) {
  const value = text
    .trim()
    .toLowerCase()
    .replace(/[.,_-]+/g, ' ')
    .replace(/\s+/g, ' ')
  const labels: Record<string, string> = {
    'first class honours': 'first',
    'upper second class honours': 'upper_second',
    'lower second class honours': 'lower_second',
    'second class honours': 'second',
    'third class honours': 'third',
    'ordinary degree': 'ordinary',
    '2:1': 'upper_second',
    '2:2': 'lower_second',
  }
  if (Object.hasOwn(labels, value)) return labels[value]
  return Object.entries(honoursOptions).find(([, label]) => label === value)?.[0]
}
