import { AI_ASSISTANT } from './copy'
import { createClientId } from './client-id'
import { isRemote } from './asset-base'
import type { AiChatContextTag, ReasoningEffort, RunResult } from '../../../shared/types'
export type { ReasoningEffort } from '../../../shared/types'
export { showEffortForModel } from '../../../shared/ai-model-capabilities'

/**
 * 待发送附件。
 *
 * `path` 和图片预览仅在渲染层保留，不作为消息发送。
 * 预览仅保存在草稿，旧的 object URL 仍在移除时释放。
 */
export interface AiDraftAttachment {
  id: string
  name: string
  size: number
  kind: 'image' | 'file'
  /** 本地绝对路径；没有浏览器文件对象时它是唯一来源 */
  path?: string
  /** 仅图片：本地缩略图，不进入消息 */
  previewUrl?: string
  textContent?: string
  /** 图片内容（发给模型看；不写进聊天记录） */
  image?: { mime: string; data: string }
}

/**
 * 文案一律取 AI_ASSISTANT —— copy.test.ts 禁止界面中文字符串散落在组件里，
 * 这个模块同样受约束（它虽然是 lib，但仍然产出界面文字）。
 */
export const REASONING_EFFORT_LABELS: Record<ReasoningEffort, { label: string; hint: string }> = {
  low: { label: AI_ASSISTANT.EFFORT_LOW, hint: AI_ASSISTANT.EFFORT_HINT_LOW },
  medium: { label: AI_ASSISTANT.EFFORT_MEDIUM, hint: AI_ASSISTANT.EFFORT_HINT_MEDIUM },
  high: { label: AI_ASSISTANT.EFFORT_HIGH, hint: AI_ASSISTANT.EFFORT_HINT_HIGH },
  xhigh: { label: AI_ASSISTANT.EFFORT_MAX, hint: AI_ASSISTANT.EFFORT_HINT_MAX }
}

export const REASONING_EFFORT_ORDER: ReasoningEffort[] = ['low', 'medium', 'high', 'xhigh']

const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024
/** 浏览器里直接读的纯文本上限（手机端、或主进程读不了时的退路） */
const MAX_BROWSER_TEXT = 60_000

function readDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Invalid preview'))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/**
 * 读附件（docs/44 §1）：图片整张带上（发给模型看）；文件交主进程抽文字（PDF / Word / 任意文本，最多约 6 万字）。
 * 手机端没有主进程读文件，退回浏览器里读纯文本。
 */
export async function prepareDraftAttachment(file: File): Promise<AiDraftAttachment> {
  const image = file.type.startsWith('image/')
  let textContent: string | undefined
  let previewUrl: string | undefined
  let imageData: AiDraftAttachment['image']
  if (image && file.size <= MAX_IMAGE_BYTES) {
    try {
      previewUrl = await readDataUrl(file)
      const m = /^data:([^;]+);base64,(.*)$/.exec(previewUrl)
      if (m && IMAGE_MIMES.includes(m[1])) imageData = { mime: m[1], data: m[2] }
    } catch { /* 无法读取时保留文件信息 */ }
  }
  const readDocument = typeof window === 'undefined' || isRemote() ? undefined : window.miai?.aiAssistant?.readDocument
  if (!image && readDocument && file.size <= MAX_DOCUMENT_BYTES) {
    try {
      const r = await readDocument(file.name, new Uint8Array(await file.arrayBuffer()))
      if (r.ok) textContent = r.text + (r.truncated ? AI_ASSISTANT.ATTACH_TRUNCATED : '')
    } catch { /* 读取失败时仅提供文件信息 */ }
  } else if (!image && file.size <= 256 * 1024 && (file.type.startsWith('text/') || /\.(txt|md|c|h|cpp|java|py|json)$/i.test(file.name))) {
    try {
      const text = await file.text()
      const suffix = AI_ASSISTANT.ATTACH_TRUNCATED
      textContent = text.length > MAX_BROWSER_TEXT ? text.slice(0, MAX_BROWSER_TEXT - suffix.length) + suffix : text
    } catch { /* 内容读取失败时仅提供文件信息 */ }
  }
  return {
    id: createClientId(), name: file.name, size: file.size, kind: image ? 'image' : 'file',
    ...(textContent === undefined ? {} : { textContent }),
    ...(imageData ? { image: imageData } : {}),
    previewUrl
  }
}

/** 把字节数格式化成人看的大小 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** i
  return `${value >= 10 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`
}

export type AttachmentIconKind = 'image' | 'word' | 'pdf' | 'text'

/** 附件 chip 图标分类（设计稿 35）：图片 / Word / PDF / 其他文字 */
export function attachmentIconKind(a: Pick<AiDraftAttachment, 'kind' | 'name'>): AttachmentIconKind {
  if (a.kind === 'image') return 'image'
  if (/\.docx?$/i.test(a.name)) return 'word'
  if (/\.pdf$/i.test(a.name)) return 'pdf'
  return 'text'
}

/**
 * 附件 chip 副文案（设计稿 35）：
 * - 图片（已读到图片内容或预览）不重复写副文案；读不到内容时显示「仅文件信息」
 * - 文件：读不出内容 → 「仅文件信息」；以 ATTACH_TRUNCATED 结尾 → 「已截取前 6 万字」；其余显示字数
 */
export function attachmentChipSummary(
  a: Pick<AiDraftAttachment, 'kind' | 'textContent' | 'image' | 'previewUrl'>
): string {
  if (a.kind === 'image') {
    return a.image || a.previewUrl ? '' : AI_ASSISTANT.ATTACH_ONLY_META
  }
  if (a.textContent === undefined) return AI_ASSISTANT.ATTACH_ONLY_META
  if (a.textContent.endsWith(AI_ASSISTANT.ATTACH_TRUNCATED)) return AI_ASSISTANT.ATTACH_TRUNCATED_SHORT
  return AI_ASSISTANT.attachCharCount(a.textContent.length)
}

export interface PlaygroundQuickActionInput {
  onPlayground: boolean
  isRemote: boolean
  hasApiKey: boolean
  isStreaming: boolean
  contextTags: readonly Pick<AiChatContextTag, 'type'>[]
  lastResult: Pick<RunResult, 'ok' | 'canceled'> | null
}

export interface PlaygroundQuickActionState {
  visible: boolean
  canReview: boolean
  canExplainSelection: boolean
  canFixError: boolean
}

/** 练习场代码搭档快捷钮的显示与可用状态（设计稿 36） */
export function playgroundQuickActionState(input: PlaygroundQuickActionInput): PlaygroundQuickActionState {
  const visible = input.onPlayground && !input.isRemote && input.contextTags.some((t) => t.type === 'file')
  const ready = visible && input.hasApiKey && !input.isStreaming
  return {
    visible,
    canReview: ready,
    canExplainSelection: ready && input.contextTags.some((t) => t.type === 'selection'),
    canFixError: ready && Boolean(input.lastResult && !input.lastResult.ok && !input.lastResult.canceled)
  }
}
