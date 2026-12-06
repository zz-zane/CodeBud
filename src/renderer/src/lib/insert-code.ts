/**
 * AI 回答里的代码放进「运行代码」页的代码框（docs/42 §1、docs/43 J3）。
 * 换语言 + 换代码复用 runner.setCode；带「撤销」把原来的语言和代码放回去。
 */
import type { Router } from 'vue-router'
import { useRunnerStore } from '../stores/runner'
import { toast } from '../components/base/toast'
import { TOAST } from './copy'
import { LANG_LABEL } from './labels'
import { codeLangOf } from './md'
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

export function insertCodeToEditor(lang: LangOfCode, code: string, router: Router): void {
  const runner = useRunnerStore()
  const prevLang = runner.lang
  const prevCode = runner.codes[lang]
  runner.setCode(lang, code)
  if (router.currentRoute.value.path !== '/playground') void router.push('/playground')
  toast(TOAST.codeInserted(LANG_LABEL[lang]), 'success', 5000, {
    label: TOAST.CODE_INSERT_UNDO,
    run: () => runner.undoInsert(lang, prevCode, prevLang)
  })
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
