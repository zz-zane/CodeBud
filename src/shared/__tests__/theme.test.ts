import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { TITLE_SYMBOL_COLOR, TITLE_SYMBOL_COLOR_DARK, WINDOW_BG, WINDOW_BG_DARK } from '../theme'

/**
 * 原生层颜色的闸门：**把 `theme.ts` 里两个常量钉在 CSS 上**
 * （窗口底色 WINDOW_BG ← cds-adapter.css 的 `--mi-shell-canvas`；
 * 顶栏按钮符号色 TITLE_SYMBOL_COLOR ← tokens.css 的 `--mi-text`）。
 *
 * 【为什么需要它】
 * `BrowserWindow.backgroundColor` 是原生层的东西，而主进程**读不到 CSS 变量**，
 * 所以这两个值必然是**写在两处**的 —— CSS 一处、`theme.ts` 一处。
 * 本项目对「同一件事两个真源」是有旧账的（`md.ts:48-58`）。
 * 本测试就是那道赔偿：**改了 CSS 没改这里，它必须红。**
 */

const STYLES = join(__dirname, '..', '..', 'renderer', 'src', 'styles')
const TOKENS = readFileSync(join(STYLES, 'tokens.css'), 'utf8')
const ADAPTER = readFileSync(join(STYLES, 'cds-adapter.css'), 'utf8')

const canvas = /--mi-shell-canvas:\s*(#[0-9a-f]{6});/.exec(ADAPTER)?.[1]

/**
 * ⚠️ 正则里冒号**紧跟在 `text` 后面**：`--mi-text-2` / `--mi-text-3` 的冒号前
 * 还有 `-2`/`-3`，不会误命中。放宽成 `--mi-text[^:]*:` 会悄悄拿错值（假绿）。
 */
const text = /--mi-text:\s*([^;]+);/.exec(TOKENS.slice(TOKENS.indexOf(':root {')))?.[1]?.trim()

describe('窗口底色与设计令牌一致', () => {
  it('canvas 能读出来（防空匹配）', () => {
    expect(canvas).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('WINDOW_BG 逐字等于 --mi-shell-canvas', () => {
    expect(WINDOW_BG).toBe(canvas)
  })
})

describe('顶栏按钮符号色与主文字色一致（2026-10-05 顶条玻璃化）', () => {
  it('--mi-text 能读出来（防空匹配）', () => {
    expect(text).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('TITLE_SYMBOL_COLOR 逐字等于 tokens.css 的 --mi-text', () => {
    expect(TITLE_SYMBOL_COLOR).toBe(text)
  })
})

describe('深色主题（docs/48）', () => {
  const DARK = readFileSync(join(STYLES, 'dark.css'), 'utf8')
  it('原生层的两个深色值等于 dark.css', () => {
    expect(DARK).toContain(`--mi-shell-canvas: ${WINDOW_BG_DARK};`)
    expect(DARK).toContain(`--cds-text-primary: ${TITLE_SYMBOL_COLOR_DARK};`)
  })

  it('深色只换令牌，不给单个组件打补丁', () => {
    for (const f of readdirSync(STYLES).filter((x) => x.endsWith('.css'))) {
      const css = readFileSync(join(STYLES, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      expect(css.match(/\[data-mode[^{]*/g)?.map((x) => x.trim()) ?? [], f).toEqual(f === 'dark.css' ? [`[data-mode='dark']`] : [])
    }
  })

  it('三档文字、状态色、语法色压在每一种底上都读得清', () => {
    const v = (name: string): string => new RegExp(`${name}: (#[0-9a-f]{6});`).exec(DARK)![1]
    const lum = (h: string): number => {
      const [r, g, b] = [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const ratio = (a: string, b: string): number => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
    const grounds = ['--mi-shell-sidebar', '--mi-shell-canvas', '--cds-surface-0', '--cds-surface-2', '--cds-surface-3', '--cds-surface-popover'].map(v)
    const inks = ['--cds-text-primary', '--cds-text-secondary', '--mi-text-3', '--mi-blue-ink', '--mi-blue-deep', '--mi-success-deep', '--mi-error-deep', '--mi-warn-deep', '--mi-purple-ink', '--mi-cat-blue', ...[...DARK.matchAll(/(--mi-syn-\w+):/g)].map((m) => m[1])]
    for (const ink of inks) for (const g of grounds) expect(ratio(v(ink), g), `${ink} on ${g}`).toBeGreaterThanOrEqual(4.5)
    for (const bg of ['--mi-blue-deep', '--mi-btn-primary-bg', '--mi-btn-primary-hover']) expect(ratio(v('--mi-btn-primary-text'), v(bg)), bg).toBeGreaterThanOrEqual(4.5)
  })
})
