/**
 * 附件发送前的整理（docs/44 §1，Codex 第一轮）：
 * - 全部拷成纯对象：附件在 Pinia 里是响应式代理，嵌套的 image 直接过 IPC 会 DataCloneError，整条消息发不出去；
 * - 文字合计超过约 12 万字时按顺序截断并注明，而不是让主进程整条拒收。
 */
import type { AiChatAttachment } from '../../../shared/types'
import { AI_ASSISTANT } from './copy'

/** 和主进程 chat-request.ts 的 MAX_TOTAL_TEXT 对齐，留一点余量给截断说明 */
export const SEND_TEXT_BUDGET = 119_000

export function attachmentsForSend(list: readonly AiChatAttachment[]): AiChatAttachment[] {
  let left = SEND_TEXT_BUDGET
  return list.map(({ id, name, size, kind, textContent, image }) => {
    let text = textContent
    if (text !== undefined) {
      if (text.length > left) {
        const suffix = AI_ASSISTANT.ATTACH_TRUNCATED
        text = left > suffix.length ? text.slice(0, left - suffix.length) + suffix : suffix
      }
      left = Math.max(0, left - text.length)
    }
    return {
      id, name, size, kind,
      ...(text === undefined ? {} : { textContent: text }),
      ...(image ? { image: { mime: image.mime, data: image.data } } : {})
    }
  })
}
