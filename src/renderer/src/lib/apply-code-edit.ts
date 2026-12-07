/**
 * 把 AI 改动卡片应用到练习场（docs/44 §3）。只改给 AI 看过的那个文件；对不上就整组不改；应用后可撤销。
 */
import type { Router } from 'vue-router'
import { useRunnerStore } from '../stores/runner'
import { toast } from '../components/base/toast'
import { TOAST } from './copy'
import { applyEdits, type EditHunk } from '../../../shared/code-edits'

export type ApplyEditOutcome = 'applied' | 'no-file' | 'mismatch'

export function applyAiEdit(file: string, hunks: readonly EditHunk[], router: Router): ApplyEditOutcome {
  const runner = useRunnerStore()
  const source = runner.files.find((f) => f.name === file)?.code
  if (source === undefined) {
    toast(TOAST.editNoFile(file), 'error')
    return 'no-file'
  }
  const r = applyEdits(source, hunks)
  if (!r.ok) {
    toast(TOAST.EDIT_MISMATCH, 'error')
    return 'mismatch'
  }
  const lang = runner.lang
  runner.setActiveFile(file)
  runner.code = r.code
  if (router.currentRoute.value.path !== '/playground') void router.push('/playground')
  toast(TOAST.editApplied(file), 'success', 6000, {
    label: TOAST.CODE_INSERT_UNDO,
    run: () => {
      if (runner.lang !== lang || !runner.files.some((f) => f.name === file)) return
      runner.setActiveFile(file)
      runner.code = source
    }
  })
  return 'applied'
}
