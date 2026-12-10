import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCopyFeedback } from '../copy-feedback'

function makeClassEl(): HTMLElement {
  const classes = new Set<string>()
  return {
    offsetWidth: 0,
    classList: {
      add: (c: string) => classes.add(c),
      remove: (c: string) => classes.delete(c),
      contains: (c: string) => classes.has(c)
    }
  } as unknown as HTMLElement
}

describe('copy-feedback：复制反馈句柄隔离与卸载清理', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('连点同一按钮时先清旧定时器再重开，不提前熄灭 copied 或 flash', () => {
    vi.useFakeTimers()
    const ctrl = createCopyFeedback(1500, 700)
    const btn = makeClassEl()
    const block = makeClassEl()

    ctrl.triggerDom(btn, block)
    expect(btn.classList.contains('copied')).toBe(true)
    expect(block.classList.contains('mi-copy-flash')).toBe(true)

    // 400ms 后连点第二次：重置计时器
    vi.advanceTimersByTime(400)
    ctrl.triggerDom(btn, block)

    // 累计 800ms（第一次的 700ms 已过，但第二次才过 400ms）：仍应保持闪烁
    vi.advanceTimersByTime(400)
    expect(block.classList.contains('mi-copy-flash')).toBe(true)
    expect(btn.classList.contains('copied')).toBe(true)

    // 再过 350ms（第二次过 750ms）：flash 结束，copied 仍在
    vi.advanceTimersByTime(350)
    expect(block.classList.contains('mi-copy-flash')).toBe(false)
    expect(btn.classList.contains('copied')).toBe(true)

    // 再过 400ms（累计 1550ms，第一次的 1500ms 已过，第二次才过 1150ms）：copied 仍应保持
    vi.advanceTimersByTime(400)
    expect(btn.classList.contains('copied')).toBe(true)

    // 再过 400ms（第二次过 1550ms）：copied 正常结束
    vi.advanceTimersByTime(400)
    expect(btn.classList.contains('copied')).toBe(false)
    ctrl.dispose()
  })

  it('多按钮独立计数且 dispose 清理所有挂起定时器', () => {
    vi.useFakeTimers()
    const ctrl = createCopyFeedback(1500, 700)
    const copied: Record<string, boolean> = {}
    const flash: Record<string, boolean> = {}

    ctrl.triggerKey('a', (v) => { copied.a = v }, (v) => { flash.a = v })
    vi.advanceTimersByTime(300)
    ctrl.triggerKey('b', (v) => { copied.b = v }, (v) => { flash.b = v })

    expect(copied).toEqual({ a: true, b: true })
    expect(flash).toEqual({ a: true, b: true })

    // 卸载时清理所有未执行回调
    ctrl.dispose()
    vi.advanceTimersByTime(3000)
    expect(copied).toEqual({ a: true, b: true })
    expect(flash).toEqual({ a: true, b: true })
  })
})
