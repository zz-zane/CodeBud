import { ref } from 'vue'
import type { CetLevel } from '../../../shared/cet6'

/** 侧栏「四六级真题」记住上次看的等级：/cet 按它重定向，目录页进入时写入 */
const KEY = 'miai.cetLevel'

export function lastCetLevel(): CetLevel {
  try {
    return localStorage.getItem(KEY) === 'cet4' ? 'cet4' : 'cet6'
  } catch {
    return 'cet6'
  }
}

export function rememberCetLevel(level: CetLevel): void {
  try {
    localStorage.setItem(KEY, level)
  } catch {
    // 存不了就每次回到默认等级，不影响做题
  }
}

/**
 * 新手问卷里选了「现在最想先学：四六级」（docs/40 §3）：没学过课时今天页的主卡片推四六级。
 * 只决定第一次推什么，之后跟着实际学习走；记在本机。
 */
const FOCUS_KEY = 'miai.focus'
function readFocus(): boolean {
  try { return localStorage.getItem(FOCUS_KEY) === 'cet' } catch { return false }
}
export const focusCet = ref(readFocus())
export function setFocusCet(on: boolean): void {
  focusCet.value = on
  try { if (on) localStorage.setItem(FOCUS_KEY, 'cet'); else localStorage.removeItem(FOCUS_KEY) } catch { /* 只在本次生效 */ }
}
