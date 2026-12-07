/**
 * AI 回答里的代码放进「运行代码」页的代码框（docs/42 §1、docs/43 J3）。
 * 换语言 + 换代码复用 runner.setCode；带「撤销」把原来的语言和代码放回去。
 */
import type { Router } from 'vue-router'
import { useRunnerStore } from '../stores/runner'
import { toast } from '../components/base/toast'
import { TOAST } from './copy'
import { LANG_LABEL } from './labels'
import { codeLangOf, hasRunnableEntry } from './md'
import type { LangOfCode } from '../../../shared/types'

/** 一段 Markdown 里第一段能跑的代码（```java … ```）；没有返回 null */
export function firstRunnableBlock(markdown: string): { lang: LangOfCode; code: string } | null {
  const re = /```([\w+#-]*)[^\n]*\n([\s\S]*?)```/g
  let m: RegExpExecArray | null
  while ((m = re.exec(markdown)) !== null) {
    const lang = codeLangOf(m[1])
    if (lang && m[2].trim()) return { lang, code: m[2].replace(/\n$/, '') }
  }
  return null
}

/** 换掉代码框里的内容；原来有东西就在提示上给「撤销」 */
function replaceCode(lang: LangOfCode, code: string, message: string): void {
  const runner = useRunnerStore()
  const prevLang = runner.lang
  const prevCode = runner.codes[lang]
  const file = runner.activeFileOf(lang)
  runner.setCode(lang, code)
  toast(message, 'success', 8000, {
    label: TOAST.CODE_INSERT_UNDO,
    run: () => runner.undoInsert(lang, file, prevCode, prevLang)
  })
}

export function insertCodeToEditor(lang: LangOfCode, code: string, router: Router): void {
  replaceCode(lang, code, TOAST.codeInserted(LANG_LABEL[lang]))
  if (router.currentRoute.value.path !== '/playground') void router.push('/playground')
}

/** 课文代码块 / 四语言对比块「去练习场试试」：装进代码框、跳过去，能跑就直接跑 */
export function tryInPlayground(lang: LangOfCode, code: string, router: Router, fromLesson?: string): void {
  const runner = useRunnerStore()
  const autoRun = hasRunnableEntry(lang, code) && !runner.running
  replaceCode(lang, code, autoRun ? TOAST.CODE_AUTO_RUN : TOAST.CODE_SENT_TO_PLAYGROUND)
  void router.push({ path: '/playground', query: fromLesson ? { fromLesson } : undefined }).then(() => { if (autoRun) void runner.run() })
}

/**
 * 回答结束时要不要自动放进代码框：人在「运行代码」页、回答里有能跑的代码、
 * 而且**当前代码框和目标语言的代码框都是空的**（用户 2026-12-06 选定：有内容时只给按钮，不覆盖）
 */
export function autoInsertTarget(
  markdown: string,
  onPlayground: boolean,
  currentCode: string,
  codes: Record<LangOfCode, string>
): { lang: LangOfCode; code: string } | null {
  if (!onPlayground || currentCode.trim()) return null
  const block = firstRunnableBlock(markdown)
  if (!block || codes[block.lang].trim()) return null
  return block
}
