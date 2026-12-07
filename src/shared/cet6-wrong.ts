/**
 * 四六级错题集（docs/40 §1）：从已交卷记录现算，不另存一份 —— 交卷记录是唯一真源，错题集不会和它对不上。
 * 只算有核实答案的客观题（单选 / 选词填空 / 长篇匹配）；写作、翻译不进错题集。
 * 唯一落盘的是重做结果：记录里的 `drill`（答对进 mastered 不再显示，答错累计 misses）。
 */
import { isRight, isScored, type Cet6Exam, type Cet6Question, type Cet6Record, type Cet6Section } from './cet6'

export type CetWrongType = 'listening' | 'word-bank' | 'matching' | 'reading'
export const CET_WRONG_TYPES: readonly CetWrongType[] = ['listening', 'word-bank', 'matching', 'reading']

export interface CetPaper { exam: Cet6Exam; record: Cet6Record }
export interface CetWrongItem {
  exam: Cet6Exam
  section: Cet6Section
  question: Cet6Question
  type: CetWrongType
  /** 交卷时的作答（没答 = ''） */
  given: string
  /** 交卷那次 + 错题集里重做答错的次数 */
  misses: number
}
export type CetTypeAccuracy = Record<CetWrongType, { correct: number; total: number }>

export function wrongTypeOf(section: Cet6Section, q: Cet6Question): CetWrongType | null {
  if (section.type === 'listening') return q.kind === 'single-choice' ? 'listening' : null
  if (section.type !== 'reading') return null
  if (q.kind === 'word-bank') return 'word-bank'
  if (q.kind === 'matching') return 'matching'
  return q.kind === 'single-choice' ? 'reading' : null
}

const newestFirst = (a: CetPaper, b: CetPaper): number => b.exam.year - a.exam.year || b.exam.month - a.exam.month || b.exam.set - a.exam.set

function* scoredOf(papers: readonly CetPaper[]): Generator<{ paper: CetPaper; section: Cet6Section; q: Cet6Question; type: CetWrongType }> {
  for (const paper of [...papers].sort(newestFirst)) {
    if (!paper.record.submitted) continue
    for (const section of paper.exam.sections ?? []) {
      for (const q of section.questions ?? []) {
        const type = wrongTypeOf(section, q)
        if (type && isScored(q)) yield { paper, section, q, type }
      }
    }
  }
}

/** 未掌握的错题，新卷在前、卷内按题号 */
export function wrongItems(papers: readonly CetPaper[]): CetWrongItem[] {
  const out: CetWrongItem[] = []
  for (const { paper, section, q, type } of scoredOf(papers)) {
    const { record } = paper
    if (isRight(q, record.answers[q.id]) || record.drill?.mastered.includes(q.id)) continue
    out.push({ exam: paper.exam, section, question: q, type, given: record.answers[q.id] ?? '', misses: 1 + (record.drill?.misses[q.id] ?? 0) })
  }
  return out
}

/** 各题型交卷时的正确率（按交卷作答算，不含错题集里的重做） */
export function typeAccuracy(papers: readonly CetPaper[]): CetTypeAccuracy {
  const acc = Object.fromEntries(CET_WRONG_TYPES.map((t) => [t, { correct: 0, total: 0 }])) as CetTypeAccuracy
  for (const { paper, q, type } of scoredOf(papers)) {
    acc[type].total++
    if (isRight(q, paper.record.answers[q.id])) acc[type].correct++
  }
  return acc
}

/** 正确率最低的题型；没有做过任何题时为 null */
export function weakestType(acc: CetTypeAccuracy): CetWrongType | null {
  let best: CetWrongType | null = null
  for (const t of CET_WRONG_TYPES) {
    const { correct, total } = acc[t]
    if (total === 0) continue
    if (best === null || correct / total < acc[best].correct / acc[best].total) best = t
  }
  return best
}

export function masteredCount(papers: readonly CetPaper[]): number {
  return papers.reduce((n, p) => n + (p.record.submitted ? p.record.drill?.mastered.length ?? 0 : 0), 0)
}

/** 记一次重做：答对进 mastered，答错 misses +1。返回新记录，不改入参 */
export function applyDrill(record: Cet6Record, questionId: string, right: boolean): Cet6Record {
  const drill = { mastered: [...(record.drill?.mastered ?? [])], misses: { ...(record.drill?.misses ?? {}) } }
  if (right) {
    if (!drill.mastered.includes(questionId)) drill.mastered.push(questionId)
  } else {
    drill.misses[questionId] = (drill.misses[questionId] ?? 0) + 1
  }
  return { ...record, drill }
}

/** 已交卷的试卷 id 指纹：给 watch 用，草稿（submitted: false）变成已交卷时一定会变 */
export function submittedExamKey(records: Readonly<Record<string, Pick<Cet6Record, 'submitted'>>>): string {
  return Object.entries(records).filter(([, r]) => r.submitted).map(([id]) => id).sort().join(',')
}

/**
 * 连续重做的题目：最多 n 题，按题型轮流取（交错练习：相邻两题尽量不同题型），同题型内保持新卷在前。
 * 给了 type 就只取这一题型（「练这一项」）。
 */
export function drillQueue(items: readonly CetWrongItem[], n: number, type: CetWrongType | null = null): CetWrongItem[] {
  const pool = type ? items.filter((i) => i.type === type) : items
  const lanes = CET_WRONG_TYPES.map((t) => pool.filter((i) => i.type === t)).filter((l) => l.length > 0)
  const out: CetWrongItem[] = []
  for (let round = 0; out.length < n && lanes.some((l) => round < l.length); round++) {
    for (const lane of lanes) if (round < lane.length && out.length < n) out.push(lane[round])
  }
  return out
}
