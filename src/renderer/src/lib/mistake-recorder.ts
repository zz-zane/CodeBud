/**
 * 运行结果 → 常犯错误的记录（docs/47 §1）。
 *
 * 「一次」= 从第一次报这个错到它消失。中间反复运行只更新写法，不加次数；
 * 消失的那一刻拿前后两份代码对比，得到正确写法。
 */
import { createClientId } from '../../../shared/client-id'
import { MISTAKE_TEXT } from '../../../shared/copy'
import { matchError } from '../../../shared/error-match'
import { fixedSample, mistakeId, sampleAt, type Mistake, type PendingMistake } from '../../../shared/mistakes'
import type { ErrorLib, LangOfCode, RunResult } from '../../../shared/types'
import type { ProjectFile } from '../../../shared/project-files'
import { useMistakesStore } from '../stores/mistakes'
import { errorMarksOf } from './run-diagnosis'
import { errorTextOf, runView } from './run-result-view'

interface Open {
  /** 已归类的是 Mistake.id；没归类的是报错的样子 */
  key: string
  at: string
  file: string
  code: string
  pending: PendingMistake | null
}
/** 还没改好的那一次，按场合分开（练习场每门语言一格，答题每道题一格） */
const open = new Map<string, Open>()

const now = (): string => new Date().toISOString()
const sameFile = (files: readonly ProjectFile[], name: string): string | undefined => files.find((f) => f.name === name)?.code

async function close(scope: string, files: readonly ProjectFile[]): Promise<void> {
  const o = open.get(scope)
  if (!o) return
  open.delete(scope)
  const code = sameFile(files, o.file)
  const sample = code === undefined ? null : fixedSample(o.code, code, o.at)
  if (!sample) return
  await useMistakesStore().apply(o.pending ? { op: 'pend', item: { ...o.pending, sample } } : { op: 'fix', id: o.key, sample })
}

async function pend(scope: string, key: string, lang: LangOfCode, file: ProjectFile, error: string, line?: number): Promise<void> {
  const prev = open.get(scope)
  const at = now()
  const item: PendingMistake = { id: prev?.key === key && prev.pending ? prev.pending.id : createClientId(), at, lang, error, code: file.code, sample: line ? sampleAt(file.code, line, at) : null }
  open.set(scope, { key, at, file: file.name, code: file.code, pending: item })
  await useMistakesStore().apply({ op: 'pend', item })
}

/** 记一次运行。返回这一种错误（已归类的才有），界面据此说「这是第几次」 */
export async function recordRun(scope: string, lang: LangOfCode, r: RunResult, files: readonly ProjectFile[], errorLib: ErrorLib | undefined): Promise<Mistake | null> {
  if (r.canceled || r.envIssue || !files.length) return null
  if (r.ok) {
    await close(scope, files)
    return null
  }
  // 讲解卡都不给的失败（程序自己返回非零、主进程另有说明）不是一种错误；超时算
  const card = runView(r, false, { lang, errorLib }).errorCard
  if (!card && !r.timedOut) return null
  const text = errorTextOf(r)
  const hit = matchError(errorLib, lang, text)
  // 规则认得、却没给名称：环境之类的问题，不是代码写错
  if (hit && !hit.rule.name) return null
  const mark = errorMarksOf(lang, r.phase, text).find((m) => !m.file || sameFile(files, m.file) !== undefined)
  const file = files.find((f) => f.name === mark?.file) ?? files[0]
  const { name, kind } = hit?.rule ?? {}
  const known = name && kind && mark ? { name, kind, line: mark.line } : null
  const error = r.timedOut ? MISTAKE_TEXT.TIMED_OUT : text.trim() || card?.title || ''
  const key = known ? mistakeId(lang, known.name) : error.split('\n')[0].replace(/\d+/g, '')
  const prev = open.get(scope)
  const again = prev?.key === key
  if (prev && !again) await close(scope, files)

  const store = useMistakesStore()
  if (!known) {
    if (!again || prev.code !== file.code) await pend(scope, key, lang, file, error, mark?.line)
    return null
  }
  // 一个字没改又跑一遍：不用再存
  if (again && prev.code === file.code) return store.file.items.find((m) => m.id === key) ?? null
  const at = now()
  open.set(scope, { key, at, file: file.name, code: file.code, pending: null })
  const saved = await store.apply({ op: 'add', lang, name: known.name, kind: known.kind, why: hit?.explain.split('\n\n')[0] ?? '', sample: sampleAt(file.code, known.line, at), again })
  return saved?.items.find((m) => m.id === key) ?? null
}

/** 代码题跑通了但输出不对：哪里错要 AI 看 */
export function recordWrongOutput(scope: string, lang: LangOfCode, code: string, expected: string, actual: string): Promise<void> {
  return pend(scope, 'output', lang, { name: '', code }, MISTAKE_TEXT.outputDiff(expected.slice(0, 200), actual.slice(0, 200)))
}

/** 同一道题改对了：补上正确写法 */
export const recordRightOutput = (scope: string, code: string): Promise<void> => close(scope, [{ name: '', code }])

/** AI 改过的代码：没报错也可能是逻辑写错了，交给 AI 判断。报错还开着的那次会自己收尾，不重复记 */
export function recordAiEdit(lang: LangOfCode, before: string, after: string): void {
  if (open.has(`playground:${lang}`)) return
  const at = now()
  const sample = fixedSample(before, after, at)
  if (sample) void useMistakesStore().apply({ op: 'pend', item: { id: createClientId(), at, lang, error: '', code: before, sample } })
}
