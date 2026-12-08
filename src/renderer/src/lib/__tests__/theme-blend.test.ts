import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { ThemeChoice } from '../../../../shared/types'

/** 拖动开关时的预览不许动真正的主题；收尾一律回到设置（docs/48） */
const html = { dataset: {} as Record<string, string> }
const skip = vi.fn()
const fade = { effect: { pseudoElement: '::view-transition-old(root)' }, pause: vi.fn(), currentTime: 0 }
let ready: Promise<void>

beforeEach(() => {
  vi.resetModules()
  vi.useRealTimers()
  skip.mockClear()
  html.dataset = {}
  ready = Promise.resolve()
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: () => {} }) })
  vi.stubGlobal('document', {
    hidden: false,
    documentElement: html,
    getAnimations: () => [fade],
    startViewTransition: (run: () => void) => { run(); return { ready, updateCallbackDone: Promise.resolve(), skipTransition: skip } }
  })
})

async function setup(): Promise<{ theme: typeof import('../theme'); choice: ReturnType<typeof ref<ThemeChoice>> }> {
  const theme = await import('../theme')
  const choice = ref<ThemeChoice>('light')
  theme.installTheme(() => choice.value)
  return { theme, choice }
}

describe('blendTheme', () => {
  it('预览只换画面；取消后回到设置里的主题', async () => {
    const { theme } = await setup()
    const blend = await theme.blendTheme(true)
    expect([html.dataset.mode, theme.isDark.value]).toEqual(['dark', false])
    blend!.seek(0.5)
    expect(fade.currentTime).toBe(500)
    blend!.end()
    expect([html.dataset.mode, theme.isDark.value]).toEqual([undefined, false])
    expect(skip).toHaveBeenCalled()
  })

  it('途中设置被别处改成深色：收尾跟设置走', async () => {
    const { theme, choice } = await setup()
    const blend = await theme.blendTheme(true)
    choice.value = 'dark'
    await nextTick()
    blend!.end()
    expect([html.dataset.mode, theme.isDark.value]).toEqual(['dark', true])
  })

  it('拿不到快照：不预览，画面不变，也不留快照层', async () => {
    ready = Promise.reject(new Error('skipped'))
    const { theme } = await setup()
    expect(await theme.blendTheme(true)).toBeNull()
    expect(html.dataset.mode).toBeUndefined()
    expect(skip).toHaveBeenCalled()
  })
})
