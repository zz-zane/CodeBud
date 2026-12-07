/**
 * 常犯错误页面的纯展示辅助（docs/47 §1）：
 * 日期格式、折叠行 diff（裁前导缩进 + 空白可视化）、展开上下文行、分类计数。
 */
import { localDateKeyOf, parseDateKey, shiftDateKey } from '../../../shared/dates'
import {
  MISTAKE_KINDS,
  diffParts,
  type DiffPart,
  type Mistake,
  type MistakeKind,
  type MistakeSample
} from '../../../shared/mistakes'
import { MISTAKES } from './copy'

export type MistakeKindFilter = 'all' | MistakeKind

export interface MistakeContextLine {
  lineNo: number
  isTarget: boolean
  text: string
  parts?: DiffPart[]
}

const WS_ONLY = /^[ \t]+$/

/** 仅用于全是空格/制表符的差异片段，让缩进或空白错误一眼可见 */
export function visibleSpaces(text: string): string {
  return text.replace(/\t/g, '····').replace(/ /g, '·')
}

function decoratePart(p: DiffPart): DiffPart {
  if (p.kind !== 'same' && WS_ONLY.test(p.text)) {
    return { ...p, text: visibleSpaces(p.text) }
  }
  return p
}

/**
 * 折叠态的单行代码 diff：
 * - 前导缩进本身不是错误时（首段为 same），裁掉前导空格/制表符，避免浪费横向空间；
 * - 前导缩进本身就是差异时（首段为 wrong / right，如 Python 缩进不对），保留并用 · 标出。
 */
export function collapsedDiffParts(wrong: string, fixed: string | null): DiffPart[] {
  const parts = diffParts(wrong, fixed).map(decoratePart)
  if (!parts.length) return []
  if (parts[0].kind === 'same') {
    const trimmed = parts[0].text.replace(/^[ \t]+/, '')
    if (trimmed) parts[0] = { kind: 'same', text: trimmed }
    else parts.shift()
  }
  return parts
}

/** 展开态的上下文代码块（before + 带 diff 的出错行 + after），裁掉公共前导缩进、保留相对层次 */
export function contextLines(sample: MistakeSample): MistakeContextLine[] {
  const beforeLines = sample.before ? sample.before.split('\n') : []
  const afterLines = sample.after ? sample.after.split('\n') : []
  const startLine = Math.max(1, sample.lineNo - beforeLines.length)
  const targetParts = diffParts(sample.wrong, sample.fixed).map(decoratePart)

  const leadingSpaces = (s: string): number => (s.match(/^[ \t]*/) ?? [''])[0].length
  const candidates: number[] = []
  for (const line of [...beforeLines, ...afterLines]) {
    if (line.trim()) candidates.push(leadingSpaces(line))
  }
  if (targetParts.length > 0 && targetParts[0].kind === 'same') {
    if (sample.wrong.trim() || (sample.fixed && sample.fixed.trim())) {
      candidates.push(leadingSpaces(targetParts[0].text))
    }
  } else if (targetParts.length > 0) {
    // 前导缩进本身是差异（如 Python 缩进不对），不裁公共缩进
    candidates.push(0)
  }
  const dedent = candidates.length ? Math.min(...candidates) : 0
  const strip = (s: string): string => (dedent > 0 ? s.slice(dedent) : s)

  if (dedent > 0 && targetParts.length > 0 && targetParts[0].kind === 'same') {
    const rest = strip(targetParts[0].text)
    if (rest) targetParts[0] = { kind: 'same', text: rest }
    else targetParts.shift()
  }

  const out: MistakeContextLine[] = []
  beforeLines.forEach((text, i) => {
    out.push({ lineNo: startLine + i, isTarget: false, text: strip(text) })
  })
  out.push({
    lineNo: sample.lineNo,
    isTarget: true,
    text: strip(sample.wrong),
    parts: targetParts
  })
  afterLines.forEach((text, i) => {
    out.push({ lineNo: sample.lineNo + 1 + i, isTarget: false, text: strip(text) })
  })
  return out
}

/** ISO 时间 →「今天 / 昨天 / M 月 D 日」（北京时间口径） */
export function formatMistakeDate(iso: string, todayStr: string): string {
  const key = localDateKeyOf(iso)
  if (!key) return ''
  if (key === todayStr) return MISTAKES.TODAY
  if (shiftDateKey(todayStr, -1) === key) return MISTAKES.YESTERDAY
  const p = parseDateKey(key)
  return p ? MISTAKES.monthDay(p.m, p.d) : ''
}

export function countMistakesByKind(list: readonly Mistake[]): Record<MistakeKind, number> {
  const counts: Record<MistakeKind, number> = {
    typo: 0,
    structure: 0,
    usage: 0,
    logic: 0
  }
  for (const m of list) {
    if (MISTAKE_KINDS.includes(m.kind)) counts[m.kind]++
  }
  return counts
}

export function filterMistakesByKind(list: readonly Mistake[], filter: MistakeKindFilter): Mistake[] {
  if (filter === 'all') return [...list]
  return list.filter((m) => m.kind === filter)
}
