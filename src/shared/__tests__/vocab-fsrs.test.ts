import { describe, expect, it } from 'vitest'
import { REVIEW_INTERVALS_DAYS } from '../review-schedule'
import { estimateVocabMinutes, forecastVocabDue, isShortStep, nextVocabReview, normalizeVocabReview, planVocabQueue, previewVocabDue, recommendDailyNew, VOCAB_DAILY, type VocabQueueItem } from '../vocab-fsrs'

const NOW = new Date('2026-12-04T04:00:00.000Z') // 北京 12:00

describe('vocab-fsrs 排程', () => {
  it('新卡：忘记 / 模糊 / 认识进学习步骤（本轮再看），简单直接毕业到几天后', () => {
    const p = previewVocabDue(null, NOW)
    expect(isShortStep(p.again, NOW) && isShortStep(p.hard, NOW) && isShortStep(p.good, NOW)).toBe(true)
    expect(isShortStep(p.easy, NOW)).toBe(false)
    const r = nextVocabReview(null, 'easy', NOW)
    expect(r.state).toBe(2)
    expect(r.firstAt).toBe(NOW.toISOString())
    expect(r.due > '2026-12-04').toBe(true)
  })

  it('复习卡越记越牢：连续认识间隔变长，忘记计一次遗忘', () => {
    const a = nextVocabReview(null, 'easy', NOW)
    const b = nextVocabReview(a, 'good', new Date(a.dueAt))
    expect(Date.parse(b.dueAt) - Date.parse(a.dueAt)).toBeGreaterThan(Date.parse(a.dueAt) - NOW.getTime())
    const c = nextVocabReview(b, 'again', new Date(b.dueAt))
    expect(c.lapses).toBe(1)
    expect(c.firstAt).toBe(a.firstAt)
  })
})

describe('v2 → v3 迁移', () => {
  it('{ step, due } 映射为 FSRS：到期日不变，稳定度 = 原间隔，step -1 为重学', () => {
    const r = normalizeVocabReview({ step: 2, due: '2026-12-10' }, REVIEW_INTERVALS_DAYS)!
    expect(r).toMatchObject({ state: 2, due: '2026-12-10', stability: REVIEW_INTERVALS_DAYS[2], reps: 3, lapses: 0 })
    expect(r.dueAt).toBe('2026-12-09T16:00:00.000Z') // 北京 12-10 00:00
    expect(normalizeVocabReview({ step: -1, due: '2026-12-10' }, REVIEW_INTERVALS_DAYS)).toMatchObject({ state: 3, lapses: 1 })
    expect(normalizeVocabReview({ due: 'bad' }, REVIEW_INTERVALS_DAYS)).toBeNull()
  })

  it('迁移来的旧词首次学习日未知：不占当天的新词额度（2026-12-05 Codex 后端检查）', () => {
    const old = normalizeVocabReview({ step: 3, due: '2026-12-19' }, REVIEW_INTERVALS_DAYS)!
    expect(old.firstAt).toBeNull()
    const fresh = ['1', '2', '3', '4', '5'].map((id) => ({ id, addedAt: '2026-11-01T00:00:00.000Z', mastered: false, review: null }))
    expect(planVocabQueue([...fresh, { id: 'o', addedAt: '2026-11-01T00:00:00.000Z', mastered: false, review: old }], '2026-12-05', { dailyNew: 5 }).fresh).toBe(5)
    expect(normalizeVocabReview(JSON.parse(JSON.stringify(old)), REVIEW_INTERVALS_DAYS)).toEqual(old)
    expect(nextVocabReview(old, 'good', NOW).firstAt).toBeNull()
  })

  it('v3 原样读回（幂等）', () => {
    const r = nextVocabReview(null, 'good', NOW)
    expect(normalizeVocabReview(JSON.parse(JSON.stringify(r)), REVIEW_INTERVALS_DAYS)).toEqual(r)
  })
})

describe('每日队列', () => {
  const item = (id: string, over: Partial<VocabQueueItem> = {}): VocabQueueItem => ({ id, addedAt: `2026-11-01T00:00:${id.padStart(2, '0')}.000Z`, mastered: false, review: null, ...over })
  const dueRev = (day: string) => normalizeVocabReview({ step: 1, due: day }, REVIEW_INTERVALS_DAYS)

  it('复习按记忆曲线全部到期的都进队（不设上限），新词按每日新词数截断，3:1 穿插，已掌握不进队', () => {
    const fresh = Array.from({ length: 30 }, (_, i) => item(String(i)))
    const reviews = Array.from({ length: 150 }, (_, i) => item('r' + i, { review: dueRev('2026-12-03') }))
    const plan = planVocabQueue([...fresh, ...reviews, item('m', { mastered: true, review: dueRev('2026-12-01') })], '2026-12-04')
    expect(plan.review).toBe(150)
    expect(plan.fresh).toBe(VOCAB_DAILY.fresh)
    expect(plan.overflow).toBe(30 - VOCAB_DAILY.fresh)
    expect(plan.ids.slice(0, 4)).toEqual(['r0', 'r1', 'r2', '0'])
    expect(plan.ids).not.toContain('m')
    expect(planVocabQueue(fresh, '2026-12-04', { dailyNew: 5 }).fresh).toBe(5)
  })

  it('今天已学过的新卡占用额度；再背一组放宽', () => {
    const learned = Array.from({ length: 15 }, (_, i) => item('l' + i, { review: nextVocabReview(null, 'easy', NOW) }))
    const fresh = Array.from({ length: 20 }, (_, i) => item(String(i)))
    expect(planVocabQueue([...learned, ...fresh], '2026-12-04').fresh).toBe(5)
    expect(planVocabQueue([...learned, ...fresh], '2026-12-04', { extraFresh: 10 }).fresh).toBe(15)
  })

  it('未来 7 天到期预测（今天含逾期）与推荐新词数、预计用时', () => {
    const f = forecastVocabDue([item('a', { review: dueRev('2026-12-01') }), item('b', { review: dueRev('2026-12-05') }), item('c', { review: dueRev('2026-12-30') }), item('d')], '2026-12-04')
    expect(f).toEqual([1, 1, 0, 0, 0, 0, 0])
    expect(recommendDailyNew([0, 0, 0])).toBe(20)
    expect(recommendDailyNew([90, 90])).toBe(5)
    expect(VOCAB_DAILY.options).toContain(recommendDailyNew([40]))
    expect(estimateVocabMinutes(30, 9)).toBe(7)
  })
})
