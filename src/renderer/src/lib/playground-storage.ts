/**
 * 练习场代码自动保存（docs/43 J8、docs/45）。以前练习场的代码只在内存里，重开软件就没了。
 * 存在本机 localStorage（数据目录里，随安装目录走），带版本号：
 *   1 = 2026-12-06 起。四门语言各一格（codes）+ Java 多文件（javaFiles / activeJava）。
 *   2 = 2026-12-07 起。四门语言都是多文件（projects）。
 * 读口 `readPlayground` 认不出就回默认并出声（铁律 6：不许静默重建），以后改结构在 `migratePlayground` 里加一步。
 */
import { DEFAULT_FILE, isSafeFileName, type ProjectFile } from '../../../shared/project-files'
import { LANG_OF_CODE, type LangOfCode } from '../../../shared/types'

export const PLAYGROUND_KEY = 'miai.playground'
export const PLAYGROUND_VERSION = 2

export interface Project {
  files: ProjectFile[]
  active: string
}
export type Projects = Record<LangOfCode, Project>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

/** v1 → v2：Java 的多文件原样搬过去，其余语言那一格代码变成默认文件 */
function v1ToV2(r: Record<string, unknown>): Record<string, unknown> {
  const codes = obj(r.codes)
  const single = (l: LangOfCode): unknown => ({ files: [{ name: DEFAULT_FILE[l], code: codes[l] }], active: DEFAULT_FILE[l] })
  const hasJavaFiles = Array.isArray(r.javaFiles) && r.javaFiles.length > 0
  return { c: single('c'), cpp: single('cpp'), python: single('python'), java: hasJavaFiles ? { files: r.javaFiles, active: r.activeJava } : single('java') }
}

/** 任意读出来的东西 → 当前版本的完整状态。坏的部分逐项回默认 */
export function migratePlayground(raw: unknown): Projects {
  const r = obj(raw)
  const projects = obj(r.projects ? r.projects : v1ToV2(r))
  const read = (l: LangOfCode): Project => {
    const p = obj(projects[l])
    const files: ProjectFile[] = []
    for (const f of Array.isArray(p.files) ? p.files : []) {
      const name = str(obj(f).name)
      if (!isSafeFileName(l, name) || files.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue
      files.push({ name, code: str(obj(f).code) })
    }
    if (files.length === 0) files.push({ name: DEFAULT_FILE[l], code: '' })
    const active = str(p.active)
    return { files, active: files.some((f) => f.name === active) ? active : files[0].name }
  }
  return Object.fromEntries(LANG_OF_CODE.map((l) => [l, read(l)])) as Projects
}

export function readPlayground(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): Projects {
  let text: string | null = null
  try { text = storage?.getItem(PLAYGROUND_KEY) ?? null } catch { return migratePlayground(null) }
  if (text === null) return migratePlayground(null)
  try {
    return migratePlayground(JSON.parse(text))
  } catch {
    console.warn('[miai] playground autosave is not valid JSON, starting empty')
    return migratePlayground(null)
  }
}

export function writePlayground(projects: Projects, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): boolean {
  try {
    storage?.setItem(PLAYGROUND_KEY, JSON.stringify({ version: PLAYGROUND_VERSION, projects }))
    return true
  } catch {
    return false
  }
}
