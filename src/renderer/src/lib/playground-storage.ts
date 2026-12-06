/**
 * 练习场代码自动保存（docs/43 J8）。以前练习场的代码只在内存里，重开软件就没了。
 * 存在本机 localStorage（数据目录里，随安装目录走），带版本号：
 *   1 = 2026-12-06 起。四门语言各一格 + Java 多文件。
 * 读口 `readPlayground` 认不出就回默认并出声（铁律 6：不许静默重建），以后改结构在 `migratePlayground` 里加一步。
 */
import { isSafeJavaFileName, type JavaFile } from '../../../shared/java-files'
import type { LangOfCode } from '../../../shared/types'

export const PLAYGROUND_KEY = 'miai.playground'
export const PLAYGROUND_VERSION = 1

export interface PlaygroundState {
  version: number
  codes: Record<LangOfCode, string>
  /** Java 的全部文件（活动文件的内容以 codes.java 为准，存盘前会同步进来） */
  javaFiles: JavaFile[]
  activeJava: string
}

export function defaultPlayground(): PlaygroundState {
  return { version: PLAYGROUND_VERSION, codes: { c: '', cpp: '', java: '', python: '' }, javaFiles: [{ name: 'Main.java', code: '' }], activeJava: 'Main.java' }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** 任意读出来的东西 → 当前版本的完整状态。坏的部分逐项回默认 */
export function migratePlayground(raw: unknown): PlaygroundState {
  const base = defaultPlayground()
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Record<string, unknown>
  const c = (r.codes && typeof r.codes === 'object' ? r.codes : {}) as Record<string, unknown>
  const codes = { c: str(c.c), cpp: str(c.cpp), java: str(c.java), python: str(c.python) }
  const seen = new Set<string>()
  const javaFiles: JavaFile[] = []
  for (const f of Array.isArray(r.javaFiles) ? r.javaFiles : []) {
    const name = str((f as { name?: unknown })?.name)
    if (!isSafeJavaFileName(name) || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    javaFiles.push({ name, code: str((f as { code?: unknown }).code) })
  }
  if (javaFiles.length === 0) javaFiles.push({ name: 'Main.java', code: codes.java })
  const active = str(r.activeJava)
  const activeJava = javaFiles.some((f) => f.name === active) ? active : javaFiles[0].name
  return { version: PLAYGROUND_VERSION, codes, javaFiles, activeJava }
}

export function readPlayground(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): PlaygroundState {
  let text: string | null = null
  try { text = storage?.getItem(PLAYGROUND_KEY) ?? null } catch { return defaultPlayground() }
  if (text === null) return defaultPlayground()
  try {
    return migratePlayground(JSON.parse(text))
  } catch {
    console.warn('[miai] playground autosave is not valid JSON, starting empty')
    return defaultPlayground()
  }
}

export function writePlayground(state: PlaygroundState, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): boolean {
  try {
    storage?.setItem(PLAYGROUND_KEY, JSON.stringify({ ...state, version: PLAYGROUND_VERSION }))
    return true
  } catch {
    return false
  }
}
