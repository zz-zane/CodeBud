import { BrowserWindow, nativeTheme } from 'electron'
import { TITLE_SYMBOL_COLOR, TITLE_SYMBOL_COLOR_DARK, WINDOW_BG, WINDOW_BG_DARK } from '../shared/theme'
import type { ThemeChoice } from '../shared/types'

/** 系统画的部分（窗口底色、右上角三个按钮、原生菜单与滚动条）跟着主题走（docs/48） */
export const nativeColors = (): { backgroundColor: string; symbolColor: string } =>
  nativeTheme.shouldUseDarkColors
    ? { backgroundColor: WINDOW_BG_DARK, symbolColor: TITLE_SYMBOL_COLOR_DARK }
    : { backgroundColor: WINDOW_BG, symbolColor: TITLE_SYMBOL_COLOR }

function repaint(): void {
  const { backgroundColor, symbolColor } = nativeColors()
  for (const win of BrowserWindow.getAllWindows()) {
    win.setBackgroundColor(backgroundColor)
    // 没有窗口按钮悬浮层的窗口（macOS、预览窗）会抛：忽略
    try { win.setTitleBarOverlay({ color: '#00000000', symbolColor }) } catch { /* 同上 */ }
  }
}

let listening = false
export function applyNativeTheme(choice: ThemeChoice): void {
  nativeTheme.themeSource = choice
  if (!listening) {
    listening = true
    nativeTheme.on?.('updated', repaint) // 选「跟随系统」时，系统切换也会走到这里
  }
}
