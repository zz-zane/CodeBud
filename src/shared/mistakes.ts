/**
 * 常犯错误（docs/47 §1）：code-mistakes.json 的结构与全部纯逻辑。
 *
 * 同一种错误只有一条（id = 语言:名称），次数累加，只留最近几次写法，所以文件有上限。
 * 名称和类别先由离线规则库给（ErrorRule.name / kind）；规则认不出的先进 pending，攒着由 AI 一次整理。
 * 主进程是唯一写方：渲染层只发「发生了什么」（MistakeOp），不整份覆盖。
 */
import { LANG_OF_CODE, type LangOfCode } from './types'
import { MISTAKE_TEXT } from './copy'

export const MISTAKES_VERSION = 1
export const MISTAKE_KINDS = ['typo', 'structure', 'usage', 'logic'] as const
export type MistakeKind = (typeof MISTAKE_KINDS)[number]

export const MISTAKE_LIMITS = { items: 100, samples: 3, pending: 20, name: 20, why: 200, line: 200, context: 240, error: 600, code: 1500 } as const
/** 这么多天没再犯就算改掉了 */
export const MISTAKE_DONE_DAYS = 14
/** 攒到这么多条没归类的就自动整理一次（隔天的有一条也整理） */
export const MISTAKE_SORT_AT = 5

export interface MistakeSample {
  at: string
  /** 写错的那一行在文件里的行号（1 起） */
  lineNo: number
  /** 写错的那一行；少写了一整行时是空串 */
  wrong: string
  /** 改好之后的那一行；还不知道时 null */
  fixed: string | null
  /** 前后各最多两行 */
  before: string
  after: string
}
export interface Mistake {
  id: string
  lang: LangOfCode
  name: string
  kind: MistakeKind
  count: number
  firstAt: string
  lastAt: string
  /** 用户点了「我已经改掉了」的时间；再犯会清掉 */
  doneAt: string | null
  why: string
  /** 新的在前 */
  samples: MistakeSample[]
}
export interface PendingMistake {
  id: string
  at: string
  lang: LangOfCode
  /** 报错原文，或「期望输出 / 实际输出」；AI 帮改过的为空串 */
  error: string
  code: string
  sample: MistakeSample | null
}
export interface MistakeFile {
  version: typeof MISTAKES_VERSION
  items: Mistake[]
  pending: PendingMistake[]
  /** AI 自动整理 */
  auto: boolean
  /** 上次整理成功的时间与归类出的种数 */
  sorted: { at: string; count: number } | null
}

export type MistakeOp =
  /** 犯了一次。again = 还是刚才那一次没改好：只换成最新写法，不加次数 */
  | { op: 'add'; lang: LangOfCode; name: string; kind: MistakeKind; why: string; sample: MistakeSample; again?: boolean }
  /** 刚才那一次改好了：补上正确写法（按 sample.at 对应） */
  | { op: 'fix'; id: string; sample: MistakeSample }
  | { op: 'pend'; item: PendingMistake }
  | { op: 'done'; id: string; done: boolean }
  | { op: 'auto'; on: boolean }

export type MistakeSortResult = { ok: true; file: MistakeFile } | { ok: false; reason: 'empty' | 'no-key' | 'network' | 'bad-response' }

export const mistakeId = (lang: LangOfCode, name: string): string => `${lang}:${name}`
export const emptyMistakes = (): MistakeFile => ({ version: MISTAKES_VERSION, items: [], pending: [], auto: true, sorted: null })

// ---------------------------------------------------------------- 读口 / 入参校验

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {})
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const iso = (v: unknown): string | null => (typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? v : null)
const langOf = (v: unknown): LangOfCode | null => LANG_OF_CODE.find((l) => l === v) ?? null
const kindOf = (v: unknown): MistakeKind | null => MISTAKE_KINDS.find((k) => k === v) ?? null
const nameOf = (v: unknown): string => str(v, 200).replace(/\s+/g, ' ').trim().slice(0, MISTAKE_LIMITS.name)

function sampleOf(v: unknown): MistakeSample | null {
  const r = rec(v)
  const at = iso(r.at)
  if (!at) return null
  return {
    at,
    lineNo: typeof r.lineNo === 'number' && Number.isInteger(r.lineNo) && r.lineNo > 0 ? r.lineNo : 1,
    wrong: str(r.wrong, MISTAKE_LIMITS.line),
    fixed: typeof r.fixed === 'string' ? r.fixed.slice(0, MISTAKE_LIMITS.line) : null,
    before: str(r.before, MISTAKE_LIMITS.context),
    after: str(r.after, MISTAKE_LIMITS.context)
  }
}
function pendingOf(v: unknown): PendingMistake | null {
  const r = rec(v)
  const at = iso(r.at), lang = langOf(r.lang), id = str(r.id, 64)
  if (!at || !lang || !id) return null
  return { id, at, lang, error: str(r.error, MISTAKE_LIMITS.error), code: str(r.code, MISTAKE_LIMITS.code), sample: sampleOf(r.sample) }
}
function itemOf(v: unknown): Mistake | null {
  const r = rec(v)
  const lang = langOf(r.lang), kind = kindOf(r.kind), name = nameOf(r.name), lastAt = iso(r.lastAt)
  if (!lang || !kind || !name || !lastAt) return null
  return {
    id: mistakeId(lang, name), lang, name, kind, lastAt,
    count: typeof r.count === 'number' && Number.isInteger(r.count) && r.count > 0 ? r.count : 1,
    firstAt: iso(r.firstAt) ?? lastAt,
    doneAt: iso(r.doneAt),
    why: str(r.why, MISTAKE_LIMITS.why),
    samples: list(r.samples, sampleOf).slice(0, MISTAKE_LIMITS.samples)
  }
}
function list<T>(v: unknown, f: (x: unknown) => T | null): T[] {
  return (Array.isArray(v) ? v : []).map(f).filter((x): x is T => x !== null)
}

/** 读口：坏条目丢掉，其余照留 */
export function normalizeMistakes(raw: unknown): MistakeFile {
  const r = rec(raw), seen = new Set<string>(), sorted = rec(r.sorted), at = iso(sorted.at)
  return {
    version: MISTAKES_VERSION,
    items: list(r.items, itemOf).filter((m) => !seen.has(m.id) && seen.add(m.id)).slice(0, MISTAKE_LIMITS.items),
    pending: list(r.pending, pendingOf).slice(-MISTAKE_LIMITS.pending),
    auto: r.auto !== false,
    sorted: at ? { at, count: typeof sorted.count === 'number' ? sorted.count : 0 } : null
  }
}

/** IPC 入参校验；认不出 → null */
export function parseMistakeOp(raw: unknown): MistakeOp | null {
  const r = rec(raw)
  if (r.op === 'add') {
    const lang = langOf(r.lang), kind = kindOf(r.kind), name = nameOf(r.name), sample = sampleOf(r.sample)
    return lang && kind && name && sample ? { op: 'add', lang, kind, name, sample, why: str(r.why, MISTAKE_LIMITS.why), again: r.again === true } : null
  }
  if (r.op === 'fix') {
    const sample = sampleOf(r.sample)
    return typeof r.id === 'string' && sample ? { op: 'fix', id: r.id, sample } : null
  }
  if (r.op === 'pend') {
    const item = pendingOf(r.item)
    return item ? { op: 'pend', item } : null
  }
  if (r.op === 'done') return typeof r.id === 'string' ? { op: 'done', id: r.id, done: r.done === true } : null
  if (r.op === 'auto') return { op: 'auto', on: r.on === true }
  return null
}

// ---------------------------------------------------------------- 归约

function addItem(file: MistakeFile, x: Omit<Extract<MistakeOp, { op: 'add' }>, 'op'>): MistakeFile {
  const id = mistakeId(x.lang, x.name), at = x.sample.at
  const old = file.items.find((m) => m.id === id)
  const again = x.again === true && !!old
  const next: Mistake = {
    id, lang: x.lang, name: x.name, kind: old?.kind ?? x.kind, why: x.why || old?.why || '',
    count: (old?.count ?? 0) + (again ? 0 : 1), firstAt: old?.firstAt ?? at, lastAt: at, doneAt: null,
    samples: [x.sample, ...(old?.samples ?? []).slice(again ? 1 : 0)].slice(0, MISTAKE_LIMITS.samples)
  }
  const rest = file.items.filter((m) => m.id !== id)
  // 满了先丢次数最少、最久没犯的
  if (rest.length >= MISTAKE_LIMITS.items) {
    const victim = rest.reduce((a, b) => (b.count < a.count || (b.count === a.count && b.lastAt < a.lastAt) ? b : a))
    rest.splice(rest.indexOf(victim), 1)
  }
  return { ...file, items: [next, ...rest] }
}

export function applyMistakeOp(file: MistakeFile, op: MistakeOp, now: string): MistakeFile {
  const patch = (id: string, f: (m: Mistake) => Mistake): MistakeFile => ({ ...file, items: file.items.map((m) => (m.id === id ? f(m) : m)) })
  switch (op.op) {
    case 'add': return addItem(file, op)
    case 'fix': return patch(op.id, (m) => ({ ...m, samples: m.samples.map((s) => (s.at === op.sample.at ? op.sample : s)) }))
    case 'pend': return { ...file, pending: [...file.pending.filter((p) => p.id !== op.item.id), op.item].slice(-MISTAKE_LIMITS.pending) }
    case 'done': return patch(op.id, (m) => ({ ...m, doneAt: op.done ? now : null }))
    case 'auto': return { ...file, auto: op.on }
  }
}

// ---------------------------------------------------------------- 展示

/** 还在犯的（次数多的在前）与已经改掉的 */
export function splitMistakes(file: MistakeFile, now: number): { active: Mistake[]; done: Mistake[] } {
  const isDone = (m: Mistake): boolean => m.doneAt !== null || now - Date.parse(m.lastAt) > MISTAKE_DONE_DAYS * 864e5
  const sorted = [...file.items].sort((a, b) => b.count - a.count || (a.lastAt < b.lastAt ? 1 : -1))
  return { active: sorted.filter((m) => !isDone(m)), done: sorted.filter(isDone) }
}

export type DiffPart = { kind: 'same' | 'wrong' | 'right'; text: string }
/** 一行里哪里错、该写成什么：按词比对，掐头去尾留中间不同的那段 */
export function diffParts(wrong: string, fixed: string | null): DiffPart[] {
  if (fixed === null) return [{ kind: 'same', text: wrong }]
  const cut = (s: string): string[] => s.match(/\w+|\s|[<>=!+\-*/&|%]+|./gu) ?? []
  const a = cut(wrong), b = cut(fixed)
  let i = 0, j = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  const parts: DiffPart[] = [
    { kind: 'same', text: a.slice(0, i).join('') },
    { kind: 'wrong', text: a.slice(i, a.length - j).join('') },
    { kind: 'right', text: b.slice(i, b.length - j).join('') },
    { kind: 'same', text: a.slice(a.length - j).join('') }
  ]
  return parts.filter((p) => p.text)
}

/** 给 AI 的摘要：最常犯的前 10 种，一行一种 */
export function mistakesSummary(active: readonly Mistake[]): string {
  return active.slice(0, 10).map((m) => MISTAKE_TEXT.summaryLine(m.name, MISTAKE_TEXT.KIND[m.kind], m.lang, m.count, m.samples[0]?.wrong.trim() ?? '')).join('\n')
}

// ---------------------------------------------------------------- 从代码里取写法

const linesOf = (code: string): string[] => code.replace(/\r\n/g, '\n').split('\n')

/** line 从 1 起；超出范围时取最后一行 */
export function sampleAt(code: string, line: number, at: string, fixed: string | null = null): MistakeSample {
  const all = linesOf(code), i = Math.min(Math.max(line, 1), all.length) - 1
  return cap({ at, lineNo: i + 1, wrong: all[i], fixed, before: all.slice(Math.max(0, i - 2), i).join('\n'), after: all.slice(i + 1, i + 3).join('\n') })
}
const cap = (s: MistakeSample): MistakeSample => sampleOf(s) as MistakeSample

/** 两行像不像：开头和结尾相同的部分占四成以上 */
function alike(a: string, b: string): boolean {
  const min = Math.min(a.length, b.length)
  let i = 0, j = 0
  while (i < min && a[i] === b[i]) i++
  while (j < min - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  return (i + j) / Math.max(a.length, b.length) >= 0.4
}

/**
 * 从改之前、改之后的代码找出改了哪一行。编译器报的行常常是下一行（少分号），以实际改动为准。
 * 改动超过 3 行多半是重写，不算「这一处的正确写法」→ null
 */
export function fixedSample(oldCode: string, newCode: string, at: string): MistakeSample | null {
  const a = linesOf(oldCode), b = linesOf(newCode)
  let i = 0, j = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  const was = a.slice(i, a.length - j), now = b.slice(i, b.length - j)
  if ((!was.length && !now.length) || was.length > 3 || now.length > 3) return null
  // 换成了完全不像的一行：多半是另写了一段程序
  if (was[0]?.trim() && now[0]?.trim() && !alike(was[0].trim(), now[0].trim())) return null
  return cap({
    at, lineNo: i + 1, wrong: was[0] ?? '', fixed: now[0] ?? '',
    before: a.slice(Math.max(0, i - 2), i).join('\n'),
    after: a.slice(i + (was.length ? 1 : 0), i + (was.length ? 1 : 0) + 2).join('\n')
  })
}

// ---------------------------------------------------------------- AI 整理

export function buildSortPrompt(file: MistakeFile): string {
  const known = file.items.map((m) => ({ lang: m.lang, name: m.name }))
  const todo = file.pending.map((p) => ({ id: p.id, lang: p.lang, error: p.error, code: p.code, wrongLine: p.sample?.wrong, fixedLine: p.sample?.fixed ?? undefined }))
  return `${MISTAKE_TEXT.SORT_SYSTEM}\n\nknown:\n${JSON.stringify(known)}\n\ntodo:\n${JSON.stringify(todo)}`
}

/** 把 AI 的归类并进来；AI 没提到的留在 pending 下次再说。回答不是预期的 JSON → null */
export function applySorted(file: MistakeFile, answer: string, now: string): MistakeFile | null {
  let rows: unknown
  try { rows = JSON.parse(answer.slice(answer.indexOf('['), answer.lastIndexOf(']') + 1)) } catch { return null }
  if (!Array.isArray(rows)) return null
  let next = file, count = 0
  const handled = new Set<string>()
  for (const raw of rows) {
    const r = rec(raw), p = file.pending.find((x) => x.id === r.id)
    if (!p || handled.has(p.id)) continue
    const kind = kindOf(r.kind), name = nameOf(r.name)
    if (r.skip !== true && (!kind || !name)) continue
    handled.add(p.id)
    if (r.skip === true || !kind) continue
    const lines = linesOf(p.code), line = typeof r.line === 'number' ? r.line : 1
    const base = p.sample ?? sampleAt(p.code, Math.min(line, lines.length), p.at)
    next = addItem(next, { lang: p.lang, name, kind, why: str(r.why, MISTAKE_LIMITS.why), sample: cap({ ...base, fixed: base.fixed ?? (typeof r.fixed === 'string' ? r.fixed : null) }) })
    count++
  }
  if (!handled.size) return null
  return { ...next, pending: file.pending.filter((p) => !handled.has(p.id)), sorted: { at: now, count } }
}

/** 该不该自动整理：开着，而且攒够了或有隔天的 */
export function shouldAutoSort(file: MistakeFile, now: number): boolean {
  if (!file.auto || !file.pending.length) return false
  return file.pending.length >= MISTAKE_SORT_AT || now - Date.parse(file.pending[0].at) > 864e5
}
