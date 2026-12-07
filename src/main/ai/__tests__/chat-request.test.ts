import { describe, expect, it } from 'vitest'
import { validChatExtras } from '../chat-request'

describe('AI request attachment and effort validation', () => {
  const file = { id: 'id', name: 'code.py', size: 3, kind: 'file', textContent: 'abc' }
  it('accepts optional extras and each supported effort, up to six bounded files', () => {
    expect(validChatExtras(undefined, undefined)).toBe(true)
    for (const effort of ['low', 'medium', 'high', 'xhigh']) expect(validChatExtras(effort, Array(6).fill(file))).toBe(true)
    expect(validChatExtras('medium', [{ ...file, textContent: 'x'.repeat(20000) }])).toBe(true)
  })
  it('rejects malformed values, paths, oversized text and excess attachments', () => {
    for (const effort of ['max', '', null, {}, 2]) expect(validChatExtras(effort, undefined)).toBe(false)
    for (const attachments of [null, {}, [null], Array(1), Array(7).fill(file), [{ ...file, id: '' }], [{ ...file, name: '../secret' }], [{ ...file, name: 'a\nb' }], [{ ...file, size: -1 }], [{ ...file, size: 1.5 }], [{ ...file, kind: 'binary' }], [{ ...file, textContent: 'x'.repeat(60101) }], [{ ...file, path: 'secret' }]]) {
      expect(validChatExtras('medium', attachments)).toBe(false)
    }
  })
})

describe('图片附件（docs/44 §1）', () => {
  const img = { id: 'i', name: 'shot.png', size: 10, kind: 'image' as const }
  it('收合法图片，拒绝非图片类型 / 非 base64 / 挂在文件上的图片 / 多余字段', () => {
    for (const data of ['A', 'A=', 'AA===', 'AAA==', 'dGV4dA==']) {
      expect(validChatExtras(undefined, [{ ...img, image: { mime: 'image/png', data } }])).toBe(false)
    }
    expect(validChatExtras(undefined, [{ ...img, image: { mime: 'image/png', data: 'iVBORw0KGgo=' } }])).toBe(true)
    expect(validChatExtras(undefined, [{ ...img, image: { mime: 'text/html', data: 'AA==' } }])).toBe(false)
    expect(validChatExtras(undefined, [{ ...img, image: { mime: 'image/png', data: '<script>' } }])).toBe(false)
    expect(validChatExtras(undefined, [{ ...img, kind: 'file', image: { mime: 'image/png', data: 'AA==' } }])).toBe(false)
    expect(validChatExtras(undefined, [{ ...img, image: { mime: 'image/png', data: 'AA==', url: 'x' } }])).toBe(false)
  })
  it('合计文字超过约 12 万字就拒', () => {
    const big = { id: 'f', name: 'a.txt', size: 1, kind: 'file' as const, textContent: 'x'.repeat(60000) }
    expect(validChatExtras(undefined, [big, { ...big, id: 'g' }])).toBe(true)
    expect(validChatExtras(undefined, [big, { ...big, id: 'g' }, { ...big, id: 'h' }])).toBe(false)
  })
})
