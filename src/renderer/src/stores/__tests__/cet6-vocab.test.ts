/**
 * 生词本 store：闪卡撤回把评分前的 review 送回主进程。
 * review 取自响应式撤回栈（嵌套代理），整包 structuredClone 会 DataCloneError（2026-12-04 Codex 实测：已排程的卡撤回失败）。
 * 假 window.miai 用 structuredClone 收件，和真 IPC 同一个守门员。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { useCet6VocabStore } from '../cet6-vocab'
import { nextVocabReview } from '../../../../shared/vocab-fsrs'

function stub() {
  const patches: unknown[] = []
  ;(globalThis as unknown as { window: unknown }).window = {
    addEventListener: () => {},
    miai: {
      cet6: {
        vocab: {
          update: (_id: string, patch: unknown) => {
            patches.push(structuredClone(patch))
            return Promise.resolve([])
          }
        }
      }
    }
  }
  return patches
}

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => vi.unstubAllGlobals())

describe('cet6-vocab store 撤回', () => {
  it('响应式代理里的 review 也能过 IPC，写回的是纯对象', async () => {
    const patches = stub()
    const review = nextVocabReview(null, 'good', new Date('2026-12-04T04:00:00.000Z'))
    const stack = reactive([{ review }])
    const ok = await useCet6VocabStore().restore('a', stack[0].review, null)
    expect(ok).toBe(true)
    expect(patches).toEqual([{ restore: review, expect: null }])
  })

  it('撤回到新卡：restore 为 null，带上评分后的状态供主进程核对', async () => {
    const patches = stub()
    const review = nextVocabReview(null, 'good', new Date('2026-12-04T04:00:00.000Z'))
    expect(await useCet6VocabStore().restore('a', null, review)).toBe(true)
    expect(patches).toEqual([{ restore: null, expect: review }])
  })
})
