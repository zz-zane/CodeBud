/**
 * Python 本地补全与代码片段（docs/45）。
 *
 * 设计原则：
 * - 纯本地计算、零网络、零新依赖，仅在编辑器语言为 Python 时挂入（通过 languageExtension）。
 * - 涵盖关键字、常用内置函数、str / list / dict 常用方法、代码片段与文档内标识符。
 * - 所有中文说明与徽标统一从 copy.ts 的 EDITOR_IDE 读取。
 */
import { ifNotIn, snippetCompletion } from '@codemirror/autocomplete'
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete'
import type { Extension } from '@codemirror/state'
import { EDITOR_IDE } from './copy'
import {
  buildCompletionExtension,
  extractIdentifiersFromClean,
  toDocIdentifierCompletions,
  toMemberCompletion
} from './completion-shared'
import type { MemberSpec } from './completion-shared'

export type PythonKnownType = 'str' | 'list' | 'dict'

const PK = EDITOR_IDE.PY_KEYWORD
const PB = EDITOR_IDE.PY_BUILTIN
const PS = EDITOR_IDE.PY_SNIPPET
const PM = EDITOR_IDE.PY_MEMBER

const PYTHON_KEYWORDS: readonly (keyof typeof PK)[] = [
  'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'break',
  'continue', 'pass', 'try', 'except', 'finally', 'raise', 'with', 'as',
  'import', 'from', 'in', 'not', 'and', 'or', 'is', 'lambda', 'yield',
  'global', 'nonlocal', 'del', 'assert', 'True', 'False', 'None', 'async', 'await'
]

const PYTHON_KEYWORD_SET = new Set<string>(PYTHON_KEYWORDS)

const PYTHON_BUILTIN_SPECS: readonly MemberSpec[] = [
  { label: 'print', template: 'print(${})', type: 'function', detail: PB.print, boost: 3 },
  { label: 'len', template: 'len(${obj})', type: 'function', detail: PB.len, boost: 3 },
  { label: 'range', template: 'range(${stop})', type: 'function', detail: PB.range, boost: 3 },
  { label: 'int', template: 'int(${x})', type: 'function', detail: PB.int, boost: 2 },
  { label: 'float', template: 'float(${x})', type: 'function', detail: PB.float, boost: 2 },
  { label: 'str', template: 'str(${x})', type: 'function', detail: PB.str, boost: 2 },
  { label: 'bool', template: 'bool(${x})', type: 'function', detail: PB.bool, boost: 1 },
  { label: 'list', template: 'list(${iterable})', type: 'function', detail: PB.list, boost: 2 },
  { label: 'dict', template: 'dict(${})', type: 'function', detail: PB.dict, boost: 2 },
  { label: 'set', template: 'set(${iterable})', type: 'function', detail: PB.set, boost: 2 },
  { label: 'tuple', template: 'tuple(${iterable})', type: 'function', detail: PB.tuple, boost: 1 },
  { label: 'abs', template: 'abs(${x})', type: 'function', detail: PB.abs, boost: 2 },
  { label: 'min', template: 'min(${a}, ${b})', type: 'function', detail: PB.min, boost: 2 },
  { label: 'max', template: 'max(${a}, ${b})', type: 'function', detail: PB.max, boost: 2 },
  { label: 'sum', template: 'sum(${iterable})', type: 'function', detail: PB.sum, boost: 2 },
  { label: 'sorted', template: 'sorted(${iterable})', type: 'function', detail: PB.sorted, boost: 2 },
  { label: 'reversed', template: 'reversed(${seq})', type: 'function', detail: PB.reversed, boost: 1 },
  { label: 'enumerate', template: 'enumerate(${iterable})', type: 'function', detail: PB.enumerate, boost: 2 },
  { label: 'zip', template: 'zip(${a}, ${b})', type: 'function', detail: PB.zip, boost: 2 },
  { label: 'map', template: 'map(${func}, ${iterable})', type: 'function', detail: PB.map, boost: 1 },
  { label: 'filter', template: 'filter(${func}, ${iterable})', type: 'function', detail: PB.filter, boost: 1 },
  { label: 'round', template: 'round(${x})', type: 'function', detail: PB.round, boost: 1 },
  { label: 'pow', template: 'pow(${base}, ${exp})', type: 'function', detail: PB.pow, boost: 1 },
  { label: 'type', template: 'type(${obj})', type: 'function', detail: PB.type, boost: 1 },
  { label: 'isinstance', template: 'isinstance(${obj}, ${cls})', type: 'function', detail: PB.isinstance, boost: 1 },
  { label: 'open', template: 'open(${path}, "${r}")', type: 'function', detail: PB.open, boost: 1 },
  { label: 'ord', template: 'ord(${ch})', type: 'function', detail: PB.ord },
  { label: 'chr', template: 'chr(${code})', type: 'function', detail: PB.chr },
  { label: 'any', template: 'any(${iterable})', type: 'function', detail: PB.any },
  { label: 'all', template: 'all(${iterable})', type: 'function', detail: PB.all }
]

const PYTHON_MEMBER_SPECS: Record<PythonKnownType, readonly MemberSpec[]> = {
  str: [
    { label: 'split', template: 'split(${})', type: 'method', detail: PM['str.split'], boost: 4 },
    { label: 'join', template: 'join(${iterable})', type: 'method', detail: PM['str.join'], boost: 4 },
    { label: 'strip', template: 'strip(${})', type: 'method', detail: PM['str.strip'], boost: 4 },
    { label: 'lstrip', template: 'lstrip(${})', type: 'method', detail: PM['str.lstrip'], boost: 1 },
    { label: 'rstrip', template: 'rstrip(${})', type: 'method', detail: PM['str.rstrip'], boost: 1 },
    { label: 'replace', template: 'replace(${old}, ${new})', type: 'method', detail: PM['str.replace'], boost: 3 },
    { label: 'find', template: 'find(${sub})', type: 'method', detail: PM['str.find'], boost: 3 },
    { label: 'index', template: 'index(${sub})', type: 'method', detail: PM['str.index'], boost: 2 },
    { label: 'startswith', template: 'startswith(${prefix})', type: 'method', detail: PM['str.startswith'], boost: 2 },
    { label: 'endswith', template: 'endswith(${suffix})', type: 'method', detail: PM['str.endswith'], boost: 2 },
    { label: 'lower', template: 'lower()', type: 'method', detail: PM['str.lower'], boost: 2 },
    { label: 'upper', template: 'upper()', type: 'method', detail: PM['str.upper'], boost: 2 },
    { label: 'title', template: 'title()', type: 'method', detail: PM['str.title'], boost: 1 },
    { label: 'isdigit', template: 'isdigit()', type: 'method', detail: PM['str.isdigit'], boost: 2 },
    { label: 'isalpha', template: 'isalpha()', type: 'method', detail: PM['str.isalpha'], boost: 1 },
    { label: 'isalnum', template: 'isalnum()', type: 'method', detail: PM['str.isalnum'], boost: 1 },
    { label: 'count', template: 'count(${sub})', type: 'method', detail: PM['str.count'], boost: 2 },
    { label: 'format', template: 'format(${})', type: 'method', detail: PM['str.format'], boost: 1 }
  ],
  list: [
    { label: 'append', template: 'append(${item})', type: 'method', detail: PM['list.append'], boost: 4 },
    { label: 'extend', template: 'extend(${iterable})', type: 'method', detail: PM['list.extend'], boost: 3 },
    { label: 'insert', template: 'insert(${index}, ${item})', type: 'method', detail: PM['list.insert'], boost: 2 },
    { label: 'pop', template: 'pop(${})', type: 'method', detail: PM['list.pop'], boost: 3 },
    { label: 'remove', template: 'remove(${item})', type: 'method', detail: PM['list.remove'], boost: 3 },
    { label: 'clear', template: 'clear()', type: 'method', detail: PM['list.clear'], boost: 1 },
    { label: 'index', template: 'index(${item})', type: 'method', detail: PM['list.index'], boost: 2 },
    { label: 'count', template: 'count(${item})', type: 'method', detail: PM['list.count'], boost: 2 },
    { label: 'sort', template: 'sort()', type: 'method', detail: PM['list.sort'], boost: 3 },
    { label: 'reverse', template: 'reverse()', type: 'method', detail: PM['list.reverse'], boost: 2 },
    { label: 'copy', template: 'copy()', type: 'method', detail: PM['list.copy'], boost: 1 }
  ],
  dict: [
    { label: 'get', template: 'get(${key}, ${default})', type: 'method', detail: PM['dict.get'], boost: 4 },
    { label: 'keys', template: 'keys()', type: 'method', detail: PM['dict.keys'], boost: 3 },
    { label: 'values', template: 'values()', type: 'method', detail: PM['dict.values'], boost: 3 },
    { label: 'items', template: 'items()', type: 'method', detail: PM['dict.items'], boost: 4 },
    { label: 'pop', template: 'pop(${key})', type: 'method', detail: PM['dict.pop'], boost: 3 },
    { label: 'update', template: 'update(${other})', type: 'method', detail: PM['dict.update'], boost: 2 },
    { label: 'setdefault', template: 'setdefault(${key}, ${default})', type: 'method', detail: PM['dict.setdefault'], boost: 2 },
    { label: 'clear', template: 'clear()', type: 'method', detail: PM['dict.clear'], boost: 1 },
    { label: 'copy', template: 'copy()', type: 'method', detail: PM['dict.copy'], boost: 1 }
  ]
}

const PYTHON_MEMBER_COMPLETIONS: Record<PythonKnownType, readonly Completion[]> = {
  str: PYTHON_MEMBER_SPECS.str.map(toMemberCompletion),
  list: PYTHON_MEMBER_SPECS.list.map(toMemberCompletion),
  dict: PYTHON_MEMBER_SPECS.dict.map(toMemberCompletion)
}

/** Python 代码片段清单（缩进固定 4 空格，符合 PEP 8） */
export const PYTHON_SNIPPET_COMPLETIONS: readonly Completion[] = [
  snippetCompletion('def ${name}(${params}):\n    ${pass}', {
    label: 'def',
    type: 'snippet',
    detail: PS.def,
    boost: 4
  }),
  snippetCompletion('class ${Name}:\n    def __init__(self${}):\n        ${pass}', {
    label: 'class',
    type: 'snippet',
    detail: PS.class,
    boost: 3
  }),
  snippetCompletion('for ${item} in ${iterable}:\n    ${pass}', {
    label: 'for',
    type: 'snippet',
    detail: PS.for,
    boost: 4
  }),
  snippetCompletion('while ${cond}:\n    ${pass}', {
    label: 'while',
    type: 'snippet',
    detail: PS.while,
    boost: 3
  }),
  snippetCompletion('if ${cond}:\n    ${pass}', {
    label: 'if',
    type: 'snippet',
    detail: PS.if,
    boost: 3
  }),
  snippetCompletion('if __name__ == "__main__":\n    ${main()}', {
    label: 'ifmain',
    type: 'snippet',
    detail: PS.ifmain,
    boost: 4
  }),
  snippetCompletion('try:\n    ${pass}\nexcept ${Exception} as ${e}:\n    ${pass}', {
    label: 'try',
    type: 'snippet',
    detail: PS.try,
    boost: 3
  }),
  snippetCompletion('input("${}")', {
    label: 'input',
    type: 'snippet',
    detail: PS.input,
    boost: 4
  })
]

const PYTHON_KEYWORD_COMPLETIONS: readonly Completion[] = PYTHON_KEYWORDS.map((kw) => ({
  label: kw,
  type: 'keyword',
  detail: PK[kw],
  boost: 0
}))

const PYTHON_BUILTIN_COMPLETIONS: readonly Completion[] = PYTHON_BUILTIN_SPECS.map(toMemberCompletion)

const PYTHON_STATIC_COMPLETIONS: readonly Completion[] = [
  ...PYTHON_SNIPPET_COMPLETIONS,
  ...PYTHON_BUILTIN_COMPLETIONS,
  ...PYTHON_KEYWORD_COMPLETIONS
]

const PYTHON_STATIC_LABELS = new Set<string>(PYTHON_STATIC_COMPLETIONS.map((c) => c.label))

const PY_STRING_OR_COMMENT_RE =
  /[rRbBuUfF]{0,2}(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|#[^\n]*/g

/** 用等长空格抹去 Python 注释与单/三引号字符串，保留换行以维持偏移一致 */
export function stripPythonCommentsAndStrings(doc: string): string {
  return doc.replace(PY_STRING_OR_COMMENT_RE, (m) => m.replace(/[^\n]/g, ' '))
}

/** 抹去 Python 注释并将字符串字面量替换为占位空串 `""`，便于推断变量赋值为 str/list/dict */
function maskPythonCommentsKeepStrToken(doc: string): string {
  return doc.replace(PY_STRING_OR_COMMENT_RE, (m) => {
    if (m.startsWith('#')) return ' '.repeat(m.length)
    // 字符串字面量保留 `""` 标记（仅跨行内容用换行与空格抹平，防止内部假赋值干扰）
    const lines = m.split('\n')
    if (lines.length === 1) return '""'
    return '""' + '\n'.repeat(lines.length - 1)
  })
}

/** 轻量推断 Python 文档中 str / list / dict 变量类型（含字面量、构造器、input 与类型注解） */
export function inferPythonVarTypes(doc: string): Map<string, PythonKnownType> {
  const masked = maskPythonCommentsKeepStrToken(doc)
  const map = new Map<string, PythonKnownType>()

  const setIfValid = (name: string, kind: PythonKnownType): void => {
    if (!PYTHON_KEYWORD_SET.has(name)) map.set(name, kind)
  }

  // 1. 类型注解：`x: str` / `nums: list[int]` / `d: dict[str, int]`
  const annRe = /\b([A-Za-z_]\w*)\s*:\s*(str|list|dict)(?:\s*\[[^\]]+\])?\b/g
  let m: RegExpExecArray | null
  while ((m = annRe.exec(masked)) !== null) {
    setIfValid(m[1], m[2] as PythonKnownType)
  }

  // 2. 常见赋值推断
  const strRe = /\b([A-Za-z_]\w*)\s*=(?!=)\s*(?:""|(?:str|input)\s*\()/g
  while ((m = strRe.exec(masked)) !== null) setIfValid(m[1], 'str')

  const listRe = /\b([A-Za-z_]\w*)\s*=(?!=)\s*(?:\[|list\s*\()/g
  while ((m = listRe.exec(masked)) !== null) setIfValid(m[1], 'list')

  const dictRe = /\b([A-Za-z_]\w*)\s*=(?!=)\s*(?:\{\s*\}|\{[^}\n]*:|dict\s*\()/g
  while ((m = dictRe.exec(masked)) !== null) setIfValid(m[1], 'dict')

  return map
}

/** 扫描 Python 文档中的自定义标识符（去重，排除关键字、内置函数、片段及正在输入的词） */
export function extractPythonIdentifiers(doc: string, excludeWord?: string): string[] {
  return extractIdentifiersFromClean(stripPythonCommentsAndStrings(doc), PYTHON_STATIC_LABELS, excludeWord)
}

/** 纯函数版 Python 补全收集器，供 CompletionSource 与 Vitest 单测共用 */
export function collectPythonCompletions(
  doc: string,
  pos: number,
  explicit = false
): CompletionResult | null {
  const lineStart = doc.lastIndexOf('\n', pos - 1) + 1
  const lineBefore = doc.slice(lineStart, pos)

  // 1. 字符串字面量后点号补全：`"abc".` / `'abc'.`
  const strLitMember = /["']\s*\.\s*([A-Za-z_]\w*)?$/.exec(lineBefore)
  if (strLitMember) {
    const prefix = strLitMember[1] ?? ''
    return { from: pos - prefix.length, options: PYTHON_MEMBER_COMPLETIONS.str, validFor: /^\w*$/ }
  }

  // 2. 标识符成员访问补全：`str.` / `list.` / `dict.` / 已推断类型的变量
  const memberMatch = /(?:^|[^\w.])([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)?$/.exec(lineBefore)
  if (memberMatch) {
    const receiver = memberMatch[1]
    const prefix = memberMatch[2] ?? ''
    const from = pos - prefix.length
    if (receiver === 'str' || receiver === 'list' || receiver === 'dict') {
      return { from, options: PYTHON_MEMBER_COMPLETIONS[receiver], validFor: /^\w*$/ }
    }
    const known = inferPythonVarTypes(doc).get(receiver)
    if (known) {
      return { from, options: PYTHON_MEMBER_COMPLETIONS[known], validFor: /^\w*$/ }
    }
    return null
  }

  // 3. 词前缀补全：片段 + 内置函数 + 关键字 + 当前文档符号
  const wordMatch = /([A-Za-z_]\w*)$/.exec(lineBefore)
  if (!wordMatch && !explicit) return null

  const prefix = wordMatch ? wordMatch[1] : ''
  const from = pos - prefix.length
  const docOptions = toDocIdentifierCompletions(extractPythonIdentifiers(doc, prefix))

  return {
    from,
    options: [...PYTHON_STATIC_COMPLETIONS, ...docOptions],
    validFor: /^\w*$/
  }
}

/** Python 补全源（注释和字符串内不弹出） */
export const pythonCompletionSource: CompletionSource = ifNotIn(
  ['Comment', 'String', 'FormatString'],
  (context: CompletionContext) =>
    collectPythonCompletions(context.state.doc.toString(), context.pos, context.explicit)
)

/** Python 补全扩展（只在 Python 模式下挂入） */
export function pythonCompletionExtension(): Extension {
  return buildCompletionExtension(pythonCompletionSource)
}
