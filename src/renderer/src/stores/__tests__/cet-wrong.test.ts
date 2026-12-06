/**
 * 错题集 store：重做结果写进那套卷的记录。记录取自响应式 records（answers / marks 是嵌套代理），
 * 直接过 IPC 会 DataCloneError（2026-12-06 实机：重做答对后没存上）。假 window.miai 用 structuredClone 收件，和真 IPC 同一个守门员。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { emptyRecord, type Cet6Exam } from '../../../../shared/cet6'
import { useCet6Store } from '../cet6'
import { useCet6WrongStore } from '../cet-wrong'

const saved: Array<{ id: string; record: unknown }> = []
beforeEach(() => {
  saved.length = 0
  ;(globalThis as unknown as { window: unknown }).window = {
    addEventListener: () => {},
    miai: {
      cet6: {
        saveRecord: (id: string, record: unknown) => {
          saved.push({ id, record: structuredClone(record) })
          return Promise.resolve()
        },
        checkinSubmit: () => Promise.resolve({ ok: false })
      },
      checkinSubmit: () => Promise.resolve({ ok: false })
    }
  }
  setActivePinia(createPinia())
})
afterEach(() => { delete (globalThis as { window?: unknown }).window })

describe('错题集 store 记重做结果', () => {
  it('响应式记录也能过 IPC：答对进 mastered，store 里的记录同步更新', async () => {
    const cet = useCet6Store()
    cet.records = { '2025-06-1': { ...emptyRecord(), answers: { q1: 'B' }, marks: ['q1'], submitted: true } }
    const exam = { id: '2025-06-1', title: 't', year: 2025, month: 6, set: 1, sections: [] } as Cet6Exam
    const question = { id: 'q1', number: 1, kind: 'single-choice' as const, stem: '', blockId: 'b', answer: 'A', verified: true }
    const ok = await useCet6WrongStore().settle({ exam, section: { id: 'l', type: 'listening', title: 'L' }, question, type: 'listening', given: 'B', misses: 1 }, true)
    expect(ok).toBe(true)
    expect(saved).toEqual([{ id: '2025-06-1', record: expect.objectContaining({ answers: { q1: 'B' }, drill: { mastered: ['q1'], misses: {} } }) }])
    expect(cet.records['2025-06-1'].drill?.mastered).toEqual(['q1'])
  })
})
