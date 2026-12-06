import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import { attachmentsForSend, SEND_TEXT_BUDGET } from '../attachment-send'
import { AI_ASSISTANT } from '../copy'

describe('附件发送前整理（docs/44 §1）', () => {
  it('响应式的嵌套图片也能被结构化克隆（IPC 不再 DataCloneError）', () => {
    const list = reactive([{ id: 'i', name: 'a.png', size: 1, kind: 'image' as const, image: { mime: 'image/png', data: 'AA==' } }])
    const out = attachmentsForSend(list)
    expect(() => structuredClone(out)).not.toThrow()
    expect(out[0].image).toEqual({ mime: 'image/png', data: 'AA==' })
  })
  it('文字合计超额时按顺序截断并注明', () => {
    const big = (id: string) => ({ id, name: id + '.txt', size: 1, kind: 'file' as const, textContent: 'x'.repeat(44000) })
    const out = attachmentsForSend([big('a'), big('b'), big('c')])
    const total = out.reduce((n, a) => n + (a.textContent?.length ?? 0), 0)
    expect(total).toBeLessThanOrEqual(SEND_TEXT_BUDGET)
    expect(out[2].textContent?.endsWith(AI_ASSISTANT.ATTACH_TRUNCATED)).toBe(true)
    expect(out[0].textContent?.length).toBe(44000)
  })
})
