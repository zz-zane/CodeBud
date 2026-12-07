/**
 * 主题（docs/48）：浅色 / 深色 / 跟随系统，存在 config.theme。
 * 深色 = <html data-mode="dark">，配色在 styles/dark.css。
 * 上次的结果另存一份在本机，启动时先用它上色，读到配置前不会闪一下白。
 */
import { ref, watch } from 'vue'
import type { ThemeChoice } from '../../../shared/types'

const KEY = 'miai.dark'
/** 现在是不是深色（图表这类自己取色的要跟着重画） */
export const isDark = ref(false)

function paint(dark: boolean): void {
  isDark.value = dark
  if (dark) document.documentElement.dataset.mode = 'dark'
  else delete document.documentElement.dataset.mode
}

/** 尽早调用：先用上次的结果上色 */
export function paintLastTheme(): void {
  try { paint(localStorage.getItem(KEY) === '1') } catch { /* 存不了就等配置 */ }
}

export function installTheme(choice: () => ThemeChoice): void {
  const system = window.matchMedia('(prefers-color-scheme: dark)')
  const apply = (): void => {
    const dark = choice() === 'dark' || (choice() === 'system' && system.matches)
    paint(dark)
    try { localStorage.setItem(KEY, dark ? '1' : '0') } catch { /* 同上 */ }
  }
  system.addEventListener('change', apply)
  watch(choice, apply, { immediate: true })
}
