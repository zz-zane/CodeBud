import { describe, expect, it, vi } from 'vitest'
import {
  attachmentChipSummary,
  attachmentIconKind,
  playgroundQuickActionState,
  prepareDraftAttachment,
  REASONING_EFFORT_ORDER,
  showEffortForModel
} from './composer-types'
import { AI_ASSISTANT } from './copy'

describe('composer file preparation', () => {
  it('shows the effort choice for GPT and o-series names, not DeepSeek or unknown models', () => {
    for (const model of ['gpt-4o', ' GPT-5 ', 'openai/gpt-5', 'o3-mini', 'o4-mini']) expect(showEffortForModel(model)).toBe(true)
    for (const model of ['deepseek-chat', 'deepseek-reasoner', 'claude-sonnet', '', 'my-gpt-proxy']) expect(showEffortForModel(model)).toBe(false)
  })
  it('reads and bounds eligible text, with a truncation notice', async () => {
    const text = vi.fn(async () => 'x'.repeat(61000))
    const file = { name: 'sample.py', type: '', size: 61000, text } as unknown as File
    const result = await prepareDraftAttachment(file)
    expect(text).toHaveBeenCalledTimes(1)
    expect(result.textContent?.length).toBe(60000)
    expect(result.textContent?.endsWith(AI_ASSISTANT.ATTACH_TRUNCATED)).toBe(true)
    expect(REASONING_EFFORT_ORDER).toEqual(['low', 'medium', 'high', 'xhigh'])
  })
  it('uses metadata only for images, oversized files and read failures', async () => {
    class Reader {
      result = 'data:image/png;base64,AA=='
      onload: (() => void) | null = null
      readAsDataURL() { this.onload?.() }
    }
    vi.stubGlobal('FileReader', Reader)
    const text = vi.fn(async () => 'should not read')
    const image = await prepareDraftAttachment({ name: 'image.png', type: 'image/png', size: 10, text } as unknown as File)
    const big = await prepareDraftAttachment({ name: 'big.txt', type: 'text/plain', size: 256 * 1024 + 1, text } as unknown as File)
    const failed = await prepareDraftAttachment({ name: 'bad.txt', type: 'text/plain', size: 5, text: async () => { throw new Error('read failed') } } as unknown as File)
    expect(text).not.toHaveBeenCalled()
    expect(image).toMatchObject({ kind: 'image', previewUrl: 'data:image/png;base64,AA==' })
    expect(image.textContent).toBeUndefined()
    expect(image.image).toBeUndefined()
    Reader.prototype.readAsDataURL = function (this: Reader) { this.result = 'data:image/jpeg;base64,UklGRgAA'; this.onload?.() }
    const wrongExt = await prepareDraftAttachment({ name: 'wx.jpg', type: 'image/jpeg', size: 10, text } as unknown as File)
    expect(wrongExt.image).toEqual({ mime: 'image/webp', data: 'UklGRgAA' })
    expect(big.textContent).toBeUndefined()
    expect(failed.textContent).toBeUndefined()
    vi.unstubAllGlobals()
  })
})

describe('docs/44 attachment chip icon and summary', () => {
  it('classifies icon kind for image, Word, PDF and other text files', () => {
    expect(attachmentIconKind({ kind: 'image', name: 'shot.png' })).toBe('image')
    expect(attachmentIconKind({ kind: 'file', name: 'report.docx' })).toBe('word')
    expect(attachmentIconKind({ kind: 'file', name: 'legacy.DOC' })).toBe('word')
    expect(attachmentIconKind({ kind: 'file', name: 'slides.pdf' })).toBe('pdf')
    expect(attachmentIconKind({ kind: 'file', name: 'Main.java' })).toBe('text')
    expect(attachmentIconKind({ kind: 'file', name: 'notes.md' })).toBe('text')
  })

  it('shows char count for text files, truncation notice when clipped, and metadata-only fallback', () => {
    expect(attachmentChipSummary({ kind: 'file', textContent: 'a'.repeat(3120) })).toBe(AI_ASSISTANT.attachCharCount(3120))
    expect(attachmentChipSummary({ kind: 'file', textContent: 'hello' + AI_ASSISTANT.ATTACH_TRUNCATED })).toBe(AI_ASSISTANT.ATTACH_TRUNCATED_SHORT)
    expect(attachmentChipSummary({ kind: 'file', textContent: undefined })).toBe(AI_ASSISTANT.ATTACH_ONLY_META)
    expect(attachmentChipSummary({ kind: 'image', previewUrl: 'data:image/png;base64,AA==' })).toBe('')
    expect(attachmentChipSummary({ kind: 'image', image: { mime: 'image/png', data: 'AA==' } })).toBe('')
    expect(attachmentChipSummary({ kind: 'image' })).toBe(AI_ASSISTANT.ATTACH_ONLY_META)
  })
})

describe('docs/44 playground quick action availability', () => {
  const base = {
    onPlayground: true,
    isRemote: false,
    hasApiKey: true,
    isStreaming: false,
    contextTags: [{ type: 'file' as const }],
    lastResult: null as { ok: boolean; canceled?: boolean } | null
  }

  it('shows only on desktop playground when a file context tag is present', () => {
    expect(playgroundQuickActionState(base)).toEqual({
      visible: true,
      canReview: true,
      canExplainSelection: false,
      canFixError: false
    })
    expect(playgroundQuickActionState({ ...base, onPlayground: false }).visible).toBe(false)
    expect(playgroundQuickActionState({ ...base, isRemote: true }).visible).toBe(false)
    expect(playgroundQuickActionState({ ...base, contextTags: [{ type: 'lesson' }] }).visible).toBe(false)
  })

  it('enables explain-selection only with selection tag and fix-error only on non-canceled failed run', () => {
    const withSel = playgroundQuickActionState({
      ...base,
      contextTags: [{ type: 'file' }, { type: 'selection' }]
    })
    expect(withSel.canExplainSelection).toBe(true)
    expect(withSel.canFixError).toBe(false)

    expect(playgroundQuickActionState({ ...base, lastResult: { ok: true } }).canFixError).toBe(false)
    expect(playgroundQuickActionState({ ...base, lastResult: { ok: false, canceled: true } }).canFixError).toBe(false)
    expect(playgroundQuickActionState({ ...base, lastResult: { ok: false, canceled: false } }).canFixError).toBe(true)
  })

  it('disables all quick actions without API key or while streaming', () => {
    const full = {
      ...base,
      contextTags: [{ type: 'file' as const }, { type: 'selection' as const }],
      lastResult: { ok: false }
    }
    expect(playgroundQuickActionState({ ...full, hasApiKey: false })).toEqual({
      visible: true,
      canReview: false,
      canExplainSelection: false,
      canFixError: false
    })
    expect(playgroundQuickActionState({ ...full, isStreaming: true })).toEqual({
      visible: true,
      canReview: false,
      canExplainSelection: false,
      canFixError: false
    })
  })
})
