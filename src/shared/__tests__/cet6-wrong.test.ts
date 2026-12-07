import { describe, expect, it } from 'vitest'
import { emptyRecord, type Cet6Exam, type Cet6Question, type Cet6Record } from '../cet6'
import { applyDrill, drillQueue, masteredCount, submittedExamKey, typeAccuracy, weakestType, wrongItems, type CetPaper } from '../cet6-wrong'

const q = (id: string, kind: Cet6Question['kind'], answer = 'A'): Cet6Question => ({ id, number: Number(id.slice(1)), kind, stem: id, blockId: 'b', answer, verified: true, options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }] })
function exam(id: string, year: number, month: number): Cet6Exam {
  return {
    id, title: id, year, month, set: 1,
    sections: [
      { id: 'w', type: 'writing', title: 'W', questions: [{ id: 'w1', number: 1, kind: 'essay', stem: '', blockId: 'b' }] },
      { id: 'l', type: 'listening', title: 'L', questions: [q('q1', 'single-choice'), q('q2', 'single-choice')] },
      { id: 'r', type: 'reading', title: 'R', questions: [q('q26', 'word-bank', 'K'), q('q36', 'matching', 'C'), q('q46', 'single-choice'), { ...q('q47', 'single-choice'), verified: false }] }
    ]
  }
}
const rec = (answers: Record<string, string>, extra: Partial<Cet6Record> = {}): Cet6Record => ({ ...emptyRecord(), answers, submitted: true, ...extra })

describe('四六级错题集（docs/40 §1）', () => {
  const older: CetPaper = { exam: exam('2024-12-1', 2024, 12), record: rec({ q1: 'B', q2: 'A', q26: 'K', q36: 'A' }) }
  const newer: CetPaper = { exam: exam('2025-06-1', 2025, 6), record: rec({ q1: 'A', q2: 'A', q26: 'B', q36: 'C', q46: 'A' }) }

  it('只收已交卷的、有核实答案的客观题里答错或没答的；新卷在前', () => {
    const items = wrongItems([older, newer])
    expect(items.map((i) => `${i.exam.id}:${i.question.id}`)).toEqual(['2025-06-1:q26', '2024-12-1:q1', '2024-12-1:q36', '2024-12-1:q46'])
    expect(items.find((i) => i.question.id === 'q46')?.given).toBe('')
    expect(wrongItems([{ ...newer, record: { ...newer.record, submitted: false } }])).toEqual([])
  })

  it('重做答对就移出、答错累计次数；掌握数按 mastered 算', () => {
    let r = applyDrill(older.record, 'q1', false)
    r = applyDrill(r, 'q1', false)
    r = applyDrill(r, 'q36', true)
    expect(older.record.drill).toBeUndefined()
    const items = wrongItems([{ ...older, record: r }])
    expect(items.find((i) => i.question.id === 'q1')?.misses).toBe(3)
    expect(items.some((i) => i.question.id === 'q36')).toBe(false)
    expect(masteredCount([{ ...older, record: r }])).toBe(1)
  })

  it('题型正确率按交卷作答算；最弱题型取正确率最低的', () => {
    const acc = typeAccuracy([older, newer])
    expect(acc.listening).toEqual({ correct: 3, total: 4 })
    expect(acc['word-bank']).toEqual({ correct: 1, total: 2 })
    expect(acc.reading).toEqual({ correct: 1, total: 2 })
    expect(weakestType(acc)).toBe('word-bank')
    expect(weakestType(typeAccuracy([]))).toBeNull()
  })

  it('连续重做按题型轮流取，限制题数；可只取某一题型', () => {
    const items = wrongItems([older, newer])
    expect(drillQueue(items, 10).map((i) => i.type)).toEqual(['listening', 'word-bank', 'matching', 'reading'])
    expect(drillQueue(items, 2)).toHaveLength(2)
    expect(drillQueue(items, 10, 'matching').map((i) => i.question.id)).toEqual(['q36'])
  })

  it('submittedExamKey 仅包含已交卷的试卷 id，草稿变成已交卷时值必须变化', () => {
    const draft = { '2025-06-1': rec({}, { submitted: false }) }
    const submitted = { '2025-06-1': rec({}, { submitted: true }) }
    expect(submittedExamKey(draft)).toBe('')
    expect(submittedExamKey(submitted)).toBe('2025-06-1')
    expect(submittedExamKey(submitted)).not.toBe(submittedExamKey(draft))
    expect(submittedExamKey({ '2025-06-2': rec({}), '2025-06-1': rec({}) })).toBe('2025-06-1,2025-06-2')
  })
})
