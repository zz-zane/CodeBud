/**
 * Java 多文件（docs/43 J8）的纯逻辑：文件名校验、找运行入口。主进程（编译前再校验一次）和渲染层共用。
 */
export interface JavaFile {
  /** 文件名，形如 `Student.java`（= 类名 + .java） */
  name: string
  code: string
}

export const MAX_JAVA_FILES = 20
const CLASS_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const JAVA_KEYWORDS = new Set(['abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'void', 'volatile', 'while', 'true', 'false', 'null', 'var', 'record', 'yield'])

export type JavaNameProblem = 'empty' | 'invalid' | 'keyword' | 'duplicate' | 'too-many'

/** 新建 / 重命名时的类名检查；`current` = 重命名时原来的文件名（和自己同名不算重名）。没问题返回 null */
export function checkJavaClassName(cls: string, existing: readonly string[], current?: string): JavaNameProblem | null {
  const name = cls.trim().replace(/\.java$/i, '')
  if (!name) return 'empty'
  if (!CLASS_NAME.test(name)) return 'invalid'
  if (JAVA_KEYWORDS.has(name)) return 'keyword'
  const file = `${name}.java`
  if (existing.some((f) => f.toLowerCase() === file.toLowerCase() && f !== current)) return 'duplicate'
  if (!current && existing.length >= MAX_JAVA_FILES) return 'too-many'
  return null
}

/** 合法的文件名（主进程写盘前用：只许 `类名.java`，杜绝路径） */
export function isSafeJavaFileName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*\.java$/.test(name) && !JAVA_KEYWORDS.has(name.slice(0, -5))
}

/** 这段代码里有没有 `public static void main(String[] args)`（容忍 `String args[]`、`final`、`String...`） */
export function hasMainMethod(code: string): boolean {
  const noComments = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  return /\bstatic\s+(?:final\s+)?void\s+main\s*\(\s*(?:final\s+)?String\s*(?:\[\s*\]|\.\.\.)?\s*\w+\s*(?:\[\s*\])?\s*\)/.test(noComments)
}

/** 运行入口：当前文件有 main 就用它，否则第一个有 main 的文件；都没有返回 null */
export function entryFileOf(files: readonly JavaFile[], active: string): JavaFile | null {
  const cur = files.find((f) => f.name === active)
  if (cur && hasMainMethod(cur.code)) return cur
  return files.find((f) => hasMainMethod(f.code)) ?? null
}

/** 新建文件时写好的骨架 */
export function javaClassTemplate(cls: string): string {
  return `public class ${cls} {\n\n}\n`
}
