/** 常犯错误页上的「出题」「问 AI」：打开 AI 面板，带着那几种错误去问（docs/47） */
import type { AiChatContextTag } from '../../../shared/types'
import { mistakesSummary, type Mistake } from '../../../shared/mistakes'
import { useAiAssistantStore } from '../stores/ai-assistant'
import { useSettingsStore } from '../stores/settings'
import { useStudyStore } from '../stores/study'
import { AI_ASSISTANT } from './copy'

export const MISTAKES_TAG_ID = 'mistakes'

export function mistakesTag(list: readonly Mistake[]): AiChatContextTag {
  return { id: MISTAKES_TAG_ID, type: 'memory', title: AI_ASSISTANT.mistakesTag(list.length), content: mistakesSummary(list), removable: true }
}

function ask(text: string, tag: AiChatContextTag): void {
  const ai = useAiAssistantStore()
  ai.isOpen = true
  ai.activeTab = 'chat'
  // 没配 AI 或正在回答：先放进输入框，别丢
  if (ai.isStreaming || !(useSettingsStore().config.ai?.hasKey || useStudyStore().activeConnectionId)) ai.draft = text
  else void ai.sendMessage(text, [tag])
}

export function practiseMistakes(list: readonly Mistake[]): void {
  if (list.length) ask(AI_ASSISTANT.practiseMistakes(list.map((m) => m.name).join('」「')), mistakesTag(list))
}

export function askAboutMistake(m: Mistake): void {
  const s = m.samples[0]
  const code = s ? [s.before, s.wrong, s.after].filter(Boolean).join('\n') : ''
  ask(AI_ASSISTANT.askAboutMistake(m.name, m.count), { id: `mistake-${m.id}`, type: 'code', title: m.name, content: code, removable: true })
}
