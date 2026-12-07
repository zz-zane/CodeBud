/**
 * 练习场多文件（docs/43 J8、docs/45）的纯逻辑：文件名校验、找运行入口。主进程（写盘前再校验一次）和渲染层共用。
 */
import type { LangOfCode } from './types'

export interface ProjectFile {
  /** 文件名（含扩展名），形如 `Student.java` / `util.h` */
  name: string
  code: string
}

export const MAX_PROJECT_FILES = 20
/** 每门语言能建的文件；第一个是不写扩展名时的默认 */
export const FILE_EXTS: Record<LangOfCode, readonly string[]> = {
  c: ['.c', '.h'],
  cpp: ['.cpp', '.h', '.hpp'],
  java: ['.java'],
  python: ['.py']
}
export const DEFAULT_FILE: Record<LangOfCode, string> = { c: 'main.c', cpp: 'main.cpp', java: 'Main.java', python: 'main.py' }

const STEM = /^[A-Za-z_][A-Za-z0-9_]*$/
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
/** 这些名字建得出文件、但 Java 类 / Python import 用不了 */
const KEYWORDS: Partial<Record<LangOfCode, ReadonlySet<string>>> = {
  java: new Set('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var record yield'.split(' ')),
  python: new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '))
}

export type FileNameProblem = 'empty' | 'invalid' | 'keyword' | 'duplicate' | 'too-many'

export const isHeader = (name: string): boolean => /\.(?:h|hpp)$/.test(name)

function splitName(lang: LangOfCode, input: string): { stem: string; ext: string } {
  const name = input.trim()
  const ext = FILE_EXTS[lang].find((e) => name.toLowerCase().endsWith(e))
  return ext ? { stem: name.slice(0, -ext.length), ext } : { stem: name, ext: FILE_EXTS[lang][0] }
}

/** 用户敲的名字 → 文件名：没写扩展名就补默认的 */
export function fileNameOf(lang: LangOfCode, input: string): string {
  const { stem, ext } = splitName(lang, input)
  return stem + ext
}

/** 新建 / 重命名时的检查；`current` = 重命名时原来的文件名（和自己同名不算重名）。没问题返回 null */
export function checkFileName(lang: LangOfCode, input: string, existing: readonly string[], current?: string): FileNameProblem | null {
  const { stem, ext } = splitName(lang, input)
  if (!stem) return 'empty'
  if (!STEM.test(stem) || WINDOWS_RESERVED.test(stem)) return 'invalid'
  if (KEYWORDS[lang]?.has(stem)) return 'keyword'
  const file = (stem + ext).toLowerCase()
  if (existing.some((f) => f.toLowerCase() === file && f !== current)) return 'duplicate'
  if (!current && existing.length >= MAX_PROJECT_FILES) return 'too-many'
  return null
}

/** 合法的完整文件名（主进程写盘前用，杜绝路径） */
export function isSafeFileName(lang: LangOfCode, name: string): boolean {
  return FILE_EXTS[lang].some((e) => name.endsWith(e)) && checkFileName(lang, name, []) === null
}

/** 这个文件自己就能当入口：Java / C / C++ 有 main，Python 有 `if __name__ == '__main__'` */
export function hasMain(lang: LangOfCode, code: string): boolean {
  if (lang === 'python') return /^if\s+__name__\s*==\s*['"]__main__['"]/m.test(code)
  // 字符串和注释里的 main 不算；放在一条正则里，"http://" 才不会被当成注释
  const src = code.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ')
  return lang === 'java'
    ? /\bstatic\s+(?:final\s+)?void\s+main\s*\(\s*(?:final\s+)?String\s*(?:\[\s*\]|\.\.\.)?\s*\w+\s*(?:\[\s*\])?\s*\)/.test(src)
    : /\bmain\s*\([^;{}]*\)\s*(?:->\s*int\s*)?\{/.test(src)
}

/**
 * Python 没有 main，每个标签都可能是一段独立脚本：跑当前文件；
 * 但当前文件被别的文件 import（它是模块）时，顺着 import 往上找到真正的入口。
 */
function pythonEntry(files: readonly ProjectFile[], cur: ProjectFile): ProjectFile {
  const seen = new Set<string>()
  while (!seen.has(cur.name) && !hasMain('python', cur.code)) {
    seen.add(cur.name)
    const mod = cur.name.slice(0, -3)
    const importsIt = new RegExp(`^\\s*(?:from\\s+${mod}\\s+import\\b|import\\s+(?:[^#\\n]*,\\s*)?${mod}\\b)`, 'm')
    const users = files.filter((f) => !seen.has(f.name) && importsIt.test(f.code))
    const next = users.find((f) => f.name === DEFAULT_FILE.python) ?? users[0]
    if (!next) break
    cur = next
  }
  return cur
}

/** 运行入口：当前文件能当入口就用它，否则第一个有 main 的文件；都没有返回 null（Python 总有） */
export function entryFileOf(lang: LangOfCode, files: readonly ProjectFile[], active: string): ProjectFile | null {
  const cur = files.find((f) => f.name === active)
  if (lang === 'python') return cur ? pythonEntry(files, cur) : null
  if (cur && hasMain(lang, cur.code)) return cur
  return files.find((f) => hasMain(lang, f.code)) ?? null
}

/** 和入口一起送去运行的其余文件。C / C++ 去掉另外带 main 的源文件，否则链接报「重复定义 main」 */
export function companionFiles(lang: LangOfCode, files: readonly ProjectFile[], entry: ProjectFile): ProjectFile[] {
  return files.filter((f) => f !== entry && !((lang === 'c' || lang === 'cpp') && !isHeader(f.name) && hasMain(lang, f.code)))
}

/** 新建文件时写好的骨架 */
export function fileTemplate(lang: LangOfCode, name: string): string {
  const { stem } = splitName(lang, name)
  if (lang === 'java') return `public class ${stem} {\n\n}\n`
  if (!isHeader(name)) return ''
  const guard = name.replace('.', '_').toUpperCase()
  return `#ifndef ${guard}\n#define ${guard}\n\n#endif\n`
}
