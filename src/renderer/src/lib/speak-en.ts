import { ref } from 'vue'
import { isRemote } from './asset-base'

/**
 * 生词闪卡发音（docs/41 §2），不联网、不加依赖：
 *   · 手机浏览器：自己的 speechSynthesis（语音异步加载，voiceschanged 后才有）
 *   · 电脑端：Electron 的 speechSynthesis 在 Windows 上没有语音，改由主进程调系统 SAPI（features/speech.ts）
 * 两边都没有英文语音时 hasEnglishVoice 为 false，界面不显示朗读按钮，也不报错。
 */
export const hasEnglishVoice = ref(false)
let viaDesktop = false

function browserVoice(): SpeechSynthesisVoice | undefined {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
  const en = synth ? synth.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en')) : []
  // 本机语音优先（断网也能读），其次美式
  return en.find((v) => v.localService && v.lang === 'en-US') ?? en.find((v) => v.localService) ?? en[0]
}

function refresh(): void {
  if (browserVoice()) hasEnglishVoice.value = true
}

if (typeof window !== 'undefined' && window.speechSynthesis) {
  refresh()
  window.speechSynthesis.addEventListener?.('voiceschanged', refresh)
}

/** 进复习时调一次：电脑端问主进程有没有英文语音（第一次会起一个常驻的 PowerShell，约 1~2 秒） */
export function ensureEnglishVoice(): void {
  if (hasEnglishVoice.value || isRemote()) return
  window.miai.speech
    .hasEnglish()
    .then((ok) => {
      if (ok) {
        viaDesktop = true
        hasEnglishVoice.value = true
      }
    })
    .catch(() => { /* 没有就不显示按钮 */ })
}

export function speakEnglish(text: string): void {
  const voice = browserVoice()
  if (voice && typeof SpeechSynthesisUtterance !== 'undefined') {
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text)
    u.voice = voice
    u.lang = voice.lang
    u.rate = 0.9
    window.speechSynthesis.speak(u)
  } else if (viaDesktop) {
    void window.miai.speech.speak(text).catch(() => {})
  }
}

export function stopSpeaking(): void {
  if (typeof window !== 'undefined') window.speechSynthesis?.cancel()
  if (viaDesktop) void window.miai.speech.stop().catch(() => {})
}
