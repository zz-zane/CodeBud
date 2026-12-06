/**
 * 六级生词本（docs/27 §8.3）：类型 + 全部纯函数（选区校验、所在句、去重、增删改、AI 提示词与响应解析）。
 * 不碰 IPC / DOM / 存储。界面文案与送给模型的指令都在 copy.ts，这里不写中文字符串。
 */
import { CET6_EXAM_ID } from './cet6'
import { CET6_VOCAB_PROMPT } from './copy'
import { localDateKeyOf } from './dates'
import { REVIEW_INTERVALS_DAYS } from './review-schedule'
import { nextVocabReview, normalizeVocabReview, VOCAB_DAILY, VOCAB_GRADES, type VocabGrade, type VocabReview } from './vocab-fsrs'

export interface Cet6Gloss {
  phonetic: string
  pos: string
  meaning: string
  collocations: string[]
  translation: string
  structure: string[]
  /** 例句（英文 + 中文翻译与用法说明）；2026-12 起加入，旧释义读入时补空数组 */
  examples: Array<{ en: string; zh: string }>
  /** 形近 / 义近、易混的词（词 + 中文区别） */
  similar: Array<{ word: string; zh: string }>
  at: string
}

export interface Cet6VocabEntry {
  id: string
  text: string
  kind: 'word' | 'sentence'
  context: string
  /** level 缺省 = cet6（四级上线前加的词都没有这个字段） */
  source: { examId: string; sectionType: string; level?: 'cet4' | 'cet6' } | null
  addedAt: string
  mastered: boolean
  gloss: Cet6Gloss | null
  /** 翻卡复习进度（v2 起）。null = 还没复习过，加入当天就到期 */
  review: Cet6VocabReview | null
}

/** 翻卡进度：v3 起是 FSRS 状态（vocab-fsrs.ts）；v2 的 { step, due } 读入时迁移 */
export type Cet6VocabReview = VocabReview
export type Cet6VocabGrade = VocabGrade
export { VOCAB_GRADES }

/** 背词偏好（随文件在电脑与手机间同步）：每日新词数；复习数按记忆曲线推荐，不可设 */
export interface Cet6VocabPrefs {
  dailyNew: number
}

export interface Cet6VocabFile {
  version: 3
  prefs: Cet6VocabPrefs
  entries: Cet6VocabEntry[]
}

/** 渲染层传给主进程的新增 / 查询入参 */
export interface Cet6VocabInput {
  text: string
  context: string
  /** level 缺省 = cet6（四级上线前加的词都没有这个字段） */
  source: { examId: string; sectionType: string; level?: 'cet4' | 'cet6' } | null
}

export type Cet6LookupFail = 'no-key' | 'network' | 'timeout' | 'bad-response' | 'full'
export type Cet6LookupResult = { ok: true; entry: Cet6VocabEntry; added: boolean } | { ok: false; reason: Cet6LookupFail }

export const VOCAB_LIMITS = { text: 300, context: 600, entries: 5000, field: 1000, list: 12 } as const
const SECTION_TYPES: readonly string[] = ['writing', 'listening', 'reading', 'translation']

/** 去重键：去首尾空白、压缩空白、转小写 */
export function vocabKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** ≤ 4 个词 = 单词 / 短语，其余 = 句子 */
export function classifyText(text: string): 'word' | 'sentence' {
  const words = text.trim().split(/\s+/).filter((w) => /[A-Za-z]/.test(w))
  return words.length <= 4 ? 'word' : 'sentence'
}

/** 选区文本合格（去首尾空白后 1~300 字符且含字母）返回去空白后的文本，否则 null */
export function validateSelection(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  return text.length >= 1 && text.length <= VOCAB_LIMITS.text && /[A-Za-z]/.test(text) ? text : null
}

/** 从块级元素文本里取包含选区的那一句（按 . ? ! 切；选区跨句则取到末句），最长 600；找不到返回空串 */
export function extractContext(blockText: string, selection: string): string {
  const text = blockText.replace(/\s+/g, ' ').trim()
  const sel = selection.replace(/\s+/g, ' ').trim()
  if (!text || !sel) return ''
  const start = text.indexOf(sel)
  if (start < 0) return ''
  const last = start + sel.length - 1
  let from = 0
  for (const m of text.slice(0, start).matchAll(/[.?!]["”’')]*\s+/g)) from = (m.index ?? 0) + m[0].length
  const stop = text.slice(last).search(/[.?!]["”’')]*(\s|$)/)
  let to = stop < 0 ? text.length : last + stop + 1
  while (to < text.length && /["”’')]/.test(text[to])) to++
  return text.slice(from, to).trim().slice(0, VOCAB_LIMITS.context)
}

/** 入参清洗：不合格返回 null（主进程据此抛错） */
export function sanitizeVocabInput(raw: unknown): Cet6VocabInput | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const text = validateSelection(r.text)
  if (!text) return null
  if (typeof r.context !== 'string' || r.context.length > VOCAB_LIMITS.context) return null
  let source: Cet6VocabInput['source'] = null
  if (r.source !== null && r.source !== undefined) {
    const s = r.source as Record<string, unknown>
    if (typeof s !== 'object' || typeof s.examId !== 'string' || !CET6_EXAM_ID.test(s.examId)) return null
    if (typeof s.sectionType !== 'string' || !SECTION_TYPES.includes(s.sectionType)) return null
    if (s.level !== undefined && s.level !== 'cet4' && s.level !== 'cet6') return null
    source = { examId: s.examId, sectionType: s.sectionType, ...(s.level ? { level: s.level } : {}) }
  }
  return { text, context: r.context.trim(), source }
}

// ---------------------------------------------------------------- 文件归一化

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => str(x, VOCAB_LIMITS.field)).filter(Boolean).slice(0, VOCAB_LIMITS.list) : []

function normalizeGloss(raw: unknown): Cet6Gloss | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const g = raw as Record<string, unknown>
  return {
    phonetic: str(g.phonetic, 100),
    pos: str(g.pos, 100),
    meaning: str(g.meaning, VOCAB_LIMITS.field),
    collocations: strList(g.collocations),
    translation: str(g.translation, VOCAB_LIMITS.field),
    structure: strList(g.structure),
    examples: pairList(g.examples, 'en', 'zh').map(([en, zh]) => ({ en, zh })),
    similar: pairList(g.similar, 'word', 'zh').map(([word, zh]) => ({ word, zh })),
    at: str(g.at, 40)
  }
}

/** [{a, b}] 形状的列表：两项都取字符串，第一项为空的丢掉 */
function pairList(v: unknown, a: string, b: string): Array<[string, string]> {
  if (!Array.isArray(v)) return []
  return v
    .map((x): [string, string] => (typeof x === 'object' && x !== null ? [str((x as Record<string, unknown>)[a], VOCAB_LIMITS.field), str((x as Record<string, unknown>)[b], VOCAB_LIMITS.field)] : ['', '']))
    .filter(([first]) => !!first)
    .slice(0, VOCAB_LIMITS.list)
}

function normalizeEntry(raw: unknown): Cet6VocabEntry | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const text = validateSelection(r.text)
  const id = str(r.id, 100)
  if (!text || !id) return null
  const src = r.source as Record<string, unknown> | null | undefined
  const source =
    src && typeof src === 'object' && typeof src.examId === 'string' && CET6_EXAM_ID.test(src.examId) && typeof src.sectionType === 'string'
      ? { examId: src.examId, sectionType: src.sectionType, ...(src.level === 'cet4' || src.level === 'cet6' ? { level: src.level as 'cet4' | 'cet6' } : {}) }
      : null
  return {
    id,
    text,
    kind: classifyText(text),
    context: str(r.context, VOCAB_LIMITS.context),
    source,
    addedAt: str(r.addedAt, 40),
    mastered: r.mastered === true,
    gloss: normalizeGloss(r.gloss),
    review: normalizeReview(r.review)
  }
}

function normalizeReview(raw: unknown): Cet6VocabReview | null {
  return normalizeVocabReview(raw, REVIEW_INTERVALS_DAYS)
}

/**
 * 读口归一化 + 迁移：坏条目丢弃并 warn，好条目保留；重复键 / 重复 id 只留第一条；绝不整份丢。
 * v1 → v2：条目没有 review，补 null（= 未复习过、加入当天到期），其余字段原样保留。
 * v2 → v3（2026-12）：review 从固定间隔表的 { step, due } 换成 FSRS 状态，见 normalizeVocabReview；释义补 examples / similar 空数组。
 */
export function normalizeVocabFile(raw: unknown): Cet6VocabFile {
  const list = typeof raw === 'object' && raw !== null && Array.isArray((raw as { entries?: unknown }).entries) ? (raw as { entries: unknown[] }).entries : []
  const seen = new Set<string>()
  const entries: Cet6VocabEntry[] = []
  for (const item of list) {
    const e = normalizeEntry(item)
    if (!e || seen.has(vocabKey(e.text)) || seen.has(`id:${e.id}`)) {
      console.warn('[miai] cet6-vocab| dropped invalid or duplicate entry')
      continue
    }
    seen.add(vocabKey(e.text))
    seen.add(`id:${e.id}`)
    entries.push(e)
    if (entries.length >= VOCAB_LIMITS.entries) break
  }
  return { version: 3, prefs: normalizeVocabPrefs((raw as { prefs?: unknown } | null)?.prefs), entries }
}

/** 偏好归一化：每日新词数只认 VOCAB_DAILY.options 里的值，其余回默认 */
export function normalizeVocabPrefs(raw: unknown): Cet6VocabPrefs {
  const n = typeof raw === 'object' && raw !== null ? (raw as { dailyNew?: unknown }).dailyNew : undefined
  return { dailyNew: typeof n === 'number' && (VOCAB_DAILY.options as readonly number[]).includes(n) ? n : VOCAB_DAILY.fresh }
}

// ---------------------------------------------------------------- 归约

export type UpsertResult = { ok: true; file: Cet6VocabFile; entry: Cet6VocabEntry; added: boolean } | { ok: false; reason: 'full' }

/**
 * 新增或补释义。键已存在：给了 gloss 就只换 gloss（保留 addedAt / mastered / context / source），没给就不动；
 * 键不存在：满 5000 条拒绝，否则追加到最前。
 */
export function upsertEntry(file: Cet6VocabFile, input: Cet6VocabInput, gloss: Cet6Gloss | null, id: string, now: string): UpsertResult {
  const key = vocabKey(input.text)
  const found = file.entries.find((e) => vocabKey(e.text) === key)
  if (found) {
    if (!gloss) return { ok: true, file, entry: found, added: false }
    const entry = { ...found, gloss }
    return { ok: true, file: { ...file, entries: file.entries.map((e) => (e === found ? entry : e)) }, entry, added: false }
  }
  if (file.entries.length >= VOCAB_LIMITS.entries) return { ok: false, reason: 'full' }
  const entry: Cet6VocabEntry = {
    id, text: input.text, kind: classifyText(input.text), context: input.context, source: input.source, addedAt: now, mastered: false, gloss, review: null
  }
  return { ok: true, file: { ...file, entries: [entry, ...file.entries] }, entry, added: true }
}

export class VocabConflictError extends Error {
  constructor() { super('cet6-vocab: conflict'); this.name = 'VocabConflictError' }
}

/**
 * 只允许改 mastered，或把 review 恢复成撤回前的值（null = 新卡）；id 不存在或值不合格时原样返回。
 * 撤回带 expect（发起端评分后看到的 review）：卡片当前状态和它不一致 = 另一端在这之后又评过，抛冲突，不覆盖别人的新评分。
 */
export function updateEntry(file: Cet6VocabFile, id: string, patch: { mastered?: unknown; restore?: unknown; expect?: unknown }): Cet6VocabFile {
  if ('restore' in patch) {
    const review = patch.restore === null ? null : normalizeReview(patch.restore)
    if (patch.restore !== null && !review) return file
    if ('expect' in patch) {
      const cur = file.entries.find((e) => e.id === id)
      const want = patch.expect === null ? null : normalizeReview(patch.expect)
      if (cur && JSON.stringify(cur.review) !== JSON.stringify(want)) throw new VocabConflictError()
    }
    return { ...file, entries: file.entries.map((e) => (e.id === id ? { ...e, review } : e)) }
  }
  const mastered = patch.mastered
  if (typeof mastered !== 'boolean') return file
  return { ...file, entries: file.entries.map((e) => (e.id === id ? { ...e, mastered } : e)) }
}

// ---------------------------------------------------------------- 翻卡复习

/** 下次到期日：复习过看 review.due，没复习过 = 加入那天 */
export function vocabDueKey(e: Pick<Cet6VocabEntry, 'review' | 'addedAt'>): string {
  return e.review?.due ?? localDateKeyOf(e.addedAt) ?? '1970-01-01'
}

/** 今天该复习：没掌握且到期日 ≤ 今天 */
export function isVocabDue(e: Cet6VocabEntry, today: string): boolean {
  return !e.mastered && vocabDueKey(e) <= today
}

/** 自评：FSRS 排下次（now = 主进程时钟） */
export function gradeEntry(file: Cet6VocabFile, id: string, grade: Cet6VocabGrade, now: Date): Cet6VocabFile {
  return { ...file, entries: file.entries.map((e) => (e.id === id ? { ...e, review: nextVocabReview(e.review, grade, now) } : e)) }
}

export function removeEntries(file: Cet6VocabFile, ids: readonly string[]): Cet6VocabFile {
  const drop = new Set(ids)
  return { ...file, entries: file.entries.filter((e) => !drop.has(e.id)) }
}

// ---------------------------------------------------------------- AI

export function buildLookupPrompt(input: Pick<Cet6VocabInput, 'text' | 'context'>): string {
  return CET6_VOCAB_PROMPT[classifyText(input.text)](input.text, input.context)
}

function extractJson(text: string): Record<string, unknown> | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = (fenced ? fenced[1] : text).trim()
  for (const candidate of [body, body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1)]) {
    if (!candidate) continue
    try {
      const v: unknown = JSON.parse(candidate)
      if (typeof v === 'object' && v !== null && !Array.isArray(v)) return v as Record<string, unknown>
    } catch {
      /* 试下一个候选 */
    }
  }
  return null
}

/**
 * 宽容解析：剥围栏、缺字段补空；不是 JSON 时把全文当 meaning（单词）/ translation（句子）。
 * 空串、或解析出来所有有用字段都空 → null（调用方报 bad-response）。
 */
export function parseGloss(raw: string, kind: 'word' | 'sentence', now: string): Cet6Gloss | null {
  const text = (raw ?? '').trim()
  if (!text) return null
  const obj = extractJson(text)
  if (obj) {
    const g = normalizeGloss({ ...obj, at: now })!
    return g.meaning || g.translation || g.structure.length || g.collocations.length ? g : null
  }
  const prose = text.slice(0, VOCAB_LIMITS.field)
  return { phonetic: '', pos: '', meaning: kind === 'word' ? prose : '', collocations: [], translation: kind === 'sentence' ? prose : '', structure: [], examples: [], similar: [], at: now }
}

// ---------------------------------------------------------------- 闪卡出题方向（docs/41 §2）

/** 闪卡出题方向。偏好存本机；FSRS 记忆状态两个方向共用一份（不拆卡、不改生词本结构） */
export type VocabDirection = 'en-zh' | 'zh-en' | 'mixed'
export const VOCAB_DIRECTIONS: readonly VocabDirection[] = ['en-zh', 'zh-en', 'mixed']

/**
 * 这张卡这次怎么出。句子、没有中文释义的词一律英→中（中→英会是一张空卡，回想整句也不现实）；
 * 混合按 id + 当天日期定，同一天里同一张卡方向不变（撤回、再来一轮都一样）。
 */
export function cardFace(
  e: Pick<Cet6VocabEntry, 'id' | 'kind' | 'gloss'>,
  pref: VocabDirection,
  dayKey: string
): 'en-zh' | 'zh-en' {
  if (pref === 'en-zh' || e.kind === 'sentence' || !e.gloss?.meaning?.trim()) return 'en-zh'
  if (pref === 'zh-en') return 'zh-en'
  let h = 0
  for (const ch of e.id + dayKey) h = (h * 31 + ch.charCodeAt(0)) | 0
  return (h & 1) === 0 ? 'en-zh' : 'zh-en'
}
