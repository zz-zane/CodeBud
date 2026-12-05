/**
 * 生词闪卡排程（2026-12，调研见 agy flashcard-research.md）：ts-fsrs 默认参数（目标保持率 90%）的薄适配层。
 * 业务代码只用这里的类型与纯函数，不直接碰 ts-fsrs 的 Card / Rating。
 * 日期键一律北京时间（dates.ts），精确时刻存 UTC ISO。
 */
import { createEmptyCard, fsrs, Rating, type Card, type Grade } from 'ts-fsrs'
import { localDateKeyOf, parseDateKey, shiftDateKey } from './dates'

export type VocabGrade = 'again' | 'hard' | 'good' | 'easy'
export const VOCAB_GRADES: readonly VocabGrade[] = ['again', 'hard', 'good', 'easy']

/** 0 新卡 / 1 学习中 / 2 复习 / 3 重学 */
export type VocabCardState = 0 | 1 | 2 | 3

/** 单卡 FSRS 状态（生词本文件 v3） */
export interface VocabReview {
  state: VocabCardState
  /** 下次到期日键（北京 YYYY-MM-DD），列表 / 今天页按它算到期 */
  due: string
  /** 下次到期精确时刻（UTC ISO），学习步骤以分钟计 */
  dueAt: string
  stability: number
  difficulty: number
  reps: number
  lapses: number
  learningSteps: number
  scheduledDays: number
  lastReviewAt: string | null
  /** 第一次评分的时刻：每日新卡额度按它数。null = 未知（v2 迁移来的旧词），不占任何一天的新词额度 */
  firstAt: string | null
}

/**
 * 每日计划：新词数由用户设（选项见 options），复习不设上限 —— 按记忆曲线今天到期的都该复习，只做推荐。
 * extraFresh = 结算页「再背一组」每次加的新词数。
 */
export const VOCAB_DAILY = { fresh: 20, options: [5, 10, 15, 20, 30, 50], extraFresh: 10 } as const
/** 同一轮里一张卡最多重现几次，防止卡死在完成前 */
export const VOCAB_MAX_REPEATS = 3

const scheduler = fsrs({ enable_fuzz: false })
const RATING: Record<VocabGrade, Grade> = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy }

function toCard(r: VocabReview | null, now: Date): Card {
  if (!r) return createEmptyCard(now)
  return {
    due: new Date(r.dueAt),
    stability: r.stability,
    difficulty: r.difficulty,
    scheduled_days: r.scheduledDays,
    learning_steps: r.learningSteps,
    reps: r.reps,
    lapses: r.lapses,
    state: r.state,
    last_review: r.lastReviewAt ? new Date(r.lastReviewAt) : undefined
  }
}

function fromCard(c: Card, firstAt: string | null): VocabReview {
  const dueAt = c.due.toISOString()
  return {
    state: c.state as VocabCardState,
    due: localDateKeyOf(dueAt) ?? dueAt.slice(0, 10),
    dueAt,
    stability: round(c.stability),
    difficulty: round(c.difficulty),
    reps: c.reps,
    lapses: c.lapses,
    learningSteps: c.learning_steps,
    scheduledDays: c.scheduled_days,
    lastReviewAt: c.last_review ? c.last_review.toISOString() : null,
    firstAt
  }
}
const round = (n: number): number => Math.round(n * 1e4) / 1e4

/** 评分后的下一状态 */
export function nextVocabReview(cur: VocabReview | null, grade: VocabGrade, now: Date): VocabReview {
  return fromCard(scheduler.next(toCard(cur, now), now, RATING[grade]).card, cur ? cur.firstAt : now.toISOString())
}

/** 四档各自的下次到期时刻（按钮上显示「本轮再看 / N 天后」） */
export function previewVocabDue(cur: VocabReview | null, now: Date): Record<VocabGrade, string> {
  const rec = scheduler.repeat(toCard(cur, now), now)
  return {
    again: rec[Rating.Again].card.due.toISOString(),
    hard: rec[Rating.Hard].card.due.toISOString(),
    good: rec[Rating.Good].card.due.toISOString(),
    easy: rec[Rating.Easy].card.due.toISOString()
  }
}

/** 一小时内再到期 = 学习步骤，本轮里再出一次 */
export function isShortStep(dueAt: string, now: Date): boolean {
  return Date.parse(dueAt) - now.getTime() < 60 * 60 * 1000
}

// ---------------------------------------------------------------- 读口归一化 + v2 → v3 迁移

/** 北京时间某天 00:00 的 UTC ISO */
function beijingMidnightIso(key: string): string | null {
  const p = parseDateKey(key)
  return p ? new Date(Date.UTC(p.y, p.m - 1, p.d) - 8 * 3600 * 1000).toISOString() : null
}
const num = (v: unknown, lo: number, hi: number, dflt: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt)
const iso = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null)

/**
 * v3 形状原样校验；v2 的 { step, due }（固定间隔表 1/3/7/14/30/60 天的下标）映射成 FSRS 状态：
 * 稳定度取原间隔天数（FSRS 里稳定度就是保持率 90% 时的间隔），到期日不变，进度不丢。
 */
export function normalizeVocabReview(raw: unknown, intervals: readonly number[]): VocabReview | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (typeof r.due !== 'string' || !parseDateKey(r.due)) return null
  const dueAt = iso(r.dueAt)
  if (dueAt && typeof r.stability === 'number') {
    const state = [0, 1, 2, 3].includes(r.state as number) ? (r.state as VocabCardState) : 2
    return {
      state,
      due: r.due,
      dueAt,
      stability: num(r.stability, 0, 36500, 1),
      difficulty: num(r.difficulty, 1, 10, 5),
      reps: Math.round(num(r.reps, 0, 1e6, 0)),
      lapses: Math.round(num(r.lapses, 0, 1e6, 0)),
      learningSteps: Math.round(num(r.learningSteps, 0, 100, 0)),
      scheduledDays: Math.round(num(r.scheduledDays, 0, 36500, 0)),
      lastReviewAt: iso(r.lastReviewAt),
      firstAt: iso(r.firstAt)
    }
  }
  // v2
  const step = typeof r.step === 'number' && Number.isInteger(r.step) ? Math.max(-1, Math.min(intervals.length - 1, r.step)) : -1
  const days = step < 0 ? 1 : intervals[step]
  const at = beijingMidnightIso(r.due)
  if (!at) return null
  const last = new Date(Date.parse(at) - days * 86400000).toISOString()
  return step < 0
    ? { state: 3, due: r.due, dueAt: at, stability: 1, difficulty: 6.5, reps: 1, lapses: 1, learningSteps: 0, scheduledDays: 1, lastReviewAt: last, firstAt: null }
    : { state: 2, due: r.due, dueAt: at, stability: days, difficulty: 5, reps: step + 1, lapses: 0, learningSteps: 0, scheduledDays: days, lastReviewAt: last, firstAt: null }
}

// ---------------------------------------------------------------- 每日队列

export interface VocabQueueItem {
  id: string
  addedAt: string
  mastered: boolean
  review: VocabReview | null
}

export interface VocabQueuePlan {
  /** 这一轮的卡片 id：复习与新卡约 3:1 穿插 */
  ids: string[]
  fresh: number
  review: number
  /** 超出今日上限、留在明天以后的到期数 */
  overflow: number
}

/** 今天的队列：到期复习全部（最早到期在前）；新卡（最早加入在前）≤ 每日新词数 + 加练 − 今天已学。复习与新卡约 3:1 穿插 */
export function planVocabQueue(entries: readonly VocabQueueItem[], today: string, opts: { dailyNew?: number; extraFresh?: number } = {}): VocabQueuePlan {
  let freshDone = 0
  for (const e of entries) if (e.review?.firstAt && localDateKeyOf(e.review.firstAt) === today) freshDone++
  const live = entries.filter((e) => !e.mastered)
  const r = live.filter((e) => e.review && e.review.due <= today).sort((a, b) => a.review!.dueAt.localeCompare(b.review!.dueAt))
  const fresh = live.filter((e) => !e.review).sort((a, b) => a.addedAt.localeCompare(b.addedAt))
  const f = fresh.slice(0, Math.max(0, (opts.dailyNew ?? VOCAB_DAILY.fresh) + (opts.extraFresh ?? 0) - freshDone))
  const ids: string[] = []
  let i = 0
  let j = 0
  while (i < r.length || j < f.length) {
    for (let k = 0; k < 3 && i < r.length; k++) ids.push(r[i++].id)
    if (j < f.length) ids.push(f[j++].id)
  }
  return { ids, fresh: f.length, review: r.length, overflow: fresh.length - f.length }
}

/** 未来 n 天（含今天）每天到期的复习数；今天含已逾期的 */
export function forecastVocabDue(entries: readonly VocabQueueItem[], today: string, days = 7): number[] {
  const keys = Array.from({ length: days }, (_, i) => shiftDateKey(today, i) ?? today)
  const out = keys.map(() => 0)
  for (const e of entries) {
    if (e.mastered || !e.review) continue
    const at = e.review.due <= today ? 0 : keys.indexOf(e.review.due)
    if (at >= 0) out[at]++
  }
  return out
}

/**
 * 推荐每日新词数：每天复习控制在约 100 张（15 分钟内）。FSRS 下每个新词头一个月约复习 4–6 次，
 * 未来一周复习越重，新词越少。返回 VOCAB_DAILY.options 里的一个值。
 */
export function recommendDailyNew(forecast: readonly number[]): number {
  const avg = forecast.length ? forecast.reduce((a, b) => a + b, 0) / forecast.length : 0
  return avg >= 80 ? 5 : avg >= 50 ? 10 : avg >= 30 ? 15 : 20
}

/** 预计用时（分钟）：复习约 8 秒一张，新词约 20 秒一个（含本轮重现） */
export function estimateVocabMinutes(review: number, fresh: number): number {
  return Math.ceil((review * 8 + fresh * 20) / 60)
}
