/**
 * 主题（docs/48）：浅色 / 深色 / 跟随系统，存在 config.theme —— 那是唯一依据。
 * 深色 = <html data-mode="dark">，配色在 styles/dark.css。
 * 上次的结果另存一份在本机，启动时先用它上色，读到配置前不会闪一下白。
 */
import { ref, watch } from 'vue'
import type { ThemeChoice } from '../../../shared/types'

const KEY = 'miai.dark'
/** 真正生效的主题（图表这类自己取色的跟着重画）；拖动开关时的预览不算 */
export const isDark = ref(false)

function setMode(dark: boolean): void {
  if (dark) document.documentElement.dataset.mode = 'dark'
  else delete document.documentElement.dataset.mode
}

/** 尽早调用：先用上次的结果上色 */
export function paintLastTheme(): void {
  try { isDark.value = localStorage.getItem(KEY) === '1' } catch { /* 存不了就等配置 */ }
  setMode(isDark.value)
}

let choice = (): ThemeChoice => (isDark.value ? 'dark' : 'light')
const systemDark = (): MediaQueryList => window.matchMedia('(prefers-color-scheme: dark)')

/** 画面、isDark、本机缓存都对齐到设置 */
function sync(): void {
  isDark.value = choice() === 'dark' || (choice() === 'system' && systemDark().matches)
  setMode(isDark.value)
  try { localStorage.setItem(KEY, isDark.value ? '1' : '0') } catch { /* 同上 */ }
}

export function installTheme(get: () => ThemeChoice): void {
  choice = get
  systemDark().addEventListener('change', sync)
  watch(get, sync, { immediate: true })
}

export interface ThemeBlend {
  /** 0 = 还是旧主题，1 = 完全是新主题 */
  seek: (t: number) => void
  /** 收尾：画面回到设置里的主题（要换就先存设置） */
  end: () => void
}

/**
 * 预览另一个主题（ThemeSwitch.vue）：页面先换过去，再把换之前的快照盖在上面，由调用方按进度淡掉。
 * 拿不到快照（窗口被挡住、系统不支持）就返回 null，不预览。
 */
export async function blendTheme(dark: boolean): Promise<ThemeBlend | null> {
  if (document.hidden || !document.startViewTransition) return null
  const vt = document.startViewTransition(() => setMode(dark))
  const end = (): void => {
    sync()
    vt.skipTransition()
  }
  const ok = await Promise.race([
    vt.ready.then(() => true, () => false),
    new Promise<boolean>((done) => setTimeout(() => done(false), 400))
  ])
  if (!ok) {
    vt.skipTransition()
    await vt.updateCallbackDone
    sync()
    return null
  }
  const fades = document.getAnimations().filter((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition'))
  fades.forEach((a) => a.pause())
  return { seek: (t) => fades.forEach((a) => { a.currentTime = t * 1000 }), end } // 1000 = motion.css 里的 1s
}
