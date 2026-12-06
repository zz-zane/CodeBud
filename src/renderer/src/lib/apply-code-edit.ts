/**
 * 把 AI 改动卡片应用到练习场（docs/44 §3）。只改给 AI 看过的那个文件；对不上就整组不改；应用后可撤销。
 */
import type { Router } from 'vue-router'
import { useRunnerStore } from '../stores/runner'
import { toast } from '../components/base/toast'
import { TOAST } from './copy'
import { applyEdits, type EditHunk } from '../../../shared/code-edits'
import type { LangOfCode } from '../../../shared/types'

/** 单文件语言在 AI 眼里的文件名（和 AiPanel 自动带上的文件标签同名） */
export const SINGLE_FILE_NAME: Record<Exclude<LangOfCode, 'java'>, string> = { c: 'main.c', cpp: 'main.cpp', python: 'main.py' }

/** 练习场当前文件名 */
export function currentFileName(): string {
  const runner = useRunnerStore()
  return runner.lang === 'java' ? runner.activeJava : SINGLE_FILE_NAME[runner.lang]
}

export type ApplyEditOutcome = 'applied' | 'no-file' | 'mismatch'

export function applyAiEdit(file: string, hunks: readonly EditHunk[], router: Router): ApplyEditOutcome {
  const runner = useRunnerStore()
  const lang = runner.lang
  const java = lang === 'java'
  if (lang === 'java' ? !runner.javaFiles.some((f) => f.name === file) : file !== SINGLE_FILE_NAME[lang]) {
    toast(TOAST.editNoFile(file), 'error')
    return 'no-file'
  }
  const source = java ? (runner.allJavaFiles.find((f) => f.name === file)?.code ?? '') : runner.code
  const r = applyEdits(source, hunks)
  if (!r.ok) {
    toast(TOAST.EDIT_MISMATCH, 'error')
    return 'mismatch'
  }
  if (java) runner.setActiveJava(file)
  runner.code = r.code
  if (router.currentRoute.value.path !== '/playground') void router.push('/playground')
  toast(TOAST.editApplied(file), 'success', 6000, {
    label: TOAST.CODE_INSERT_UNDO,
    run: () => {
      if (java) {
        if (!runner.javaFiles.some((f) => f.name === file)) return
        runner.setActiveJava(file)
      }
      runner.code = source
    }
  })
  return 'applied'
}
