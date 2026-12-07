/**
 * C / C++ 本地补全与代码片段（docs/45）。
 *
 * 设计原则：
 * - 虽与 C++ 共用 `@codemirror/lang-cpp` 语法树，但补全严格按 `lang: 'c' | 'cpp'` 分流：
 *   C 模式绝不出现 C++ 专属关键字、容器、std:: 或 C++ 片段。
 * - `printf` / `scanf` / `cout` / `cin` / `vector` 片段展开时，若文件头缺少对应 #include，
 *   自动补全在文件头（已有 #include 时追加在其后），忽略注释中的 #include。
 * - 所有中文说明与徽标统一从 copy.ts 的 EDITOR_IDE 读取。
 */
import { ifNotIn, snippetCompletion } from '@codemirror/autocomplete'
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete'
import type { Extension } from '@codemirror/state'
import { EDITOR_IDE } from './copy'
import {
  buildCompletionExtension,
  extractIdentifiersFromClean,
  makeHeaderSnippetApply,
  stripCStyleComments,
  stripCStyleCommentsAndStrings,
  toDocIdentifierCompletions,
  toMemberCompletion
} from './completion-shared'
import type { MemberSpec } from './completion-shared'

export type CppDialect = 'c' | 'cpp'
export type CppKnownType = 'vector' | 'string' | 'map'

const CK = EDITOR_IDE.C_KEYWORD
const CS = EDITOR_IDE.C_SNIPPET
const CL = EDITOR_IDE.C_STDLIB
const CM = EDITOR_IDE.CPP_MEMBER

const C_KEYWORDS: readonly (keyof typeof CK)[] = [
  'int', 'long', 'short', 'char', 'float', 'double', 'void', 'unsigned', 'signed',
  'const', 'static', 'extern', 'struct', 'typedef', 'enum', 'union', 'sizeof',
  'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default',
  'break', 'continue', 'goto', 'NULL'
]

const CPP_ONLY_KEYWORDS: readonly (keyof typeof CK)[] = [
  'bool', 'true', 'false', 'nullptr', 'auto', 'class', 'public', 'private',
  'protected', 'namespace', 'using', 'new', 'delete', 'this', 'virtual',
  'override', 'template', 'typename', 'try', 'catch', 'throw', 'inline', 'constexpr'
]

const ALL_CPP_KEYWORD_SET = new Set<string>([...C_KEYWORDS, ...CPP_ONLY_KEYWORDS])

const C_STDLIB_SPECS: readonly MemberSpec[] = [
  // stdio.h（printf / scanf 由下方带自动 #include 的片段提供）
  { label: 'puts', template: 'puts(${str})', type: 'function', detail: CL.puts, boost: 2 },
  { label: 'fgets', template: 'fgets(${buf}, ${size}, stdin)', type: 'function', detail: CL.fgets, boost: 2 },
  { label: 'getchar', template: 'getchar()', type: 'function', detail: CL.getchar, boost: 1 },
  { label: 'putchar', template: 'putchar(${ch})', type: 'function', detail: CL.putchar, boost: 1 },
  { label: 'sprintf', template: 'sprintf(${buf}, "${}", ${})', type: 'function', detail: CL.sprintf, boost: 1 },
  { label: 'sscanf', template: 'sscanf(${str}, "${}", &${})', type: 'function', detail: CL.sscanf, boost: 1 },
  { label: 'fprintf', template: 'fprintf(${fp}, "${}", ${})', type: 'function', detail: CL.fprintf },
  { label: 'fscanf', template: 'fscanf(${fp}, "${}", &${})', type: 'function', detail: CL.fscanf },
  { label: 'fopen', template: 'fopen("${path}", "${r}")', type: 'function', detail: CL.fopen, boost: 1 },
  { label: 'fclose', template: 'fclose(${fp})', type: 'function', detail: CL.fclose, boost: 1 },
  // stdlib.h
  { label: 'malloc', template: 'malloc(${size})', type: 'function', detail: CL.malloc, boost: 2 },
  { label: 'calloc', template: 'calloc(${count}, ${size})', type: 'function', detail: CL.calloc, boost: 1 },
  { label: 'realloc', template: 'realloc(${ptr}, ${size})', type: 'function', detail: CL.realloc, boost: 1 },
  { label: 'free', template: 'free(${ptr})', type: 'function', detail: CL.free, boost: 2 },
  { label: 'abs', template: 'abs(${x})', type: 'function', detail: CL.abs, boost: 2 },
  { label: 'atoi', template: 'atoi(${str})', type: 'function', detail: CL.atoi, boost: 1 },
  { label: 'atof', template: 'atof(${str})', type: 'function', detail: CL.atof, boost: 1 },
  { label: 'rand', template: 'rand()', type: 'function', detail: CL.rand, boost: 1 },
  { label: 'srand', template: 'srand(${seed})', type: 'function', detail: CL.srand, boost: 1 },
  { label: 'qsort', template: 'qsort(${base}, ${count}, ${size}, ${cmp})', type: 'function', detail: CL.qsort, boost: 1 },
  { label: 'exit', template: 'exit(${0})', type: 'function', detail: CL.exit, boost: 1 },
  // string.h
  { label: 'strlen', template: 'strlen(${str})', type: 'function', detail: CL.strlen, boost: 2 },
  { label: 'strcpy', template: 'strcpy(${dst}, ${src})', type: 'function', detail: CL.strcpy, boost: 2 },
  { label: 'strncpy', template: 'strncpy(${dst}, ${src}, ${n})', type: 'function', detail: CL.strncpy, boost: 1 },
  { label: 'strcat', template: 'strcat(${dst}, ${src})', type: 'function', detail: CL.strcat, boost: 1 },
  { label: 'strcmp', template: 'strcmp(${s1}, ${s2})', type: 'function', detail: CL.strcmp, boost: 2 },
  { label: 'strncmp', template: 'strncmp(${s1}, ${s2}, ${n})', type: 'function', detail: CL.strncmp, boost: 1 },
  { label: 'strchr', template: 'strchr(${str}, ${ch})', type: 'function', detail: CL.strchr },
  { label: 'strstr', template: 'strstr(${haystack}, ${needle})', type: 'function', detail: CL.strstr },
  { label: 'memset', template: 'memset(${ptr}, ${val}, ${size})', type: 'function', detail: CL.memset, boost: 2 },
  { label: 'memcpy', template: 'memcpy(${dst}, ${src}, ${size})', type: 'function', detail: CL.memcpy, boost: 1 },
  // math.h
  { label: 'sqrt', template: 'sqrt(${x})', type: 'function', detail: CL.sqrt, boost: 2 },
  { label: 'pow', template: 'pow(${base}, ${exp})', type: 'function', detail: CL.pow, boost: 2 },
  { label: 'fabs', template: 'fabs(${x})', type: 'function', detail: CL.fabs, boost: 1 },
  { label: 'ceil', template: 'ceil(${x})', type: 'function', detail: CL.ceil, boost: 1 },
  { label: 'floor', template: 'floor(${x})', type: 'function', detail: CL.floor, boost: 1 },
  { label: 'round', template: 'round(${x})', type: 'function', detail: CL.round, boost: 1 },
  { label: 'sin', template: 'sin(${x})', type: 'function', detail: CL.sin },
  { label: 'cos', template: 'cos(${x})', type: 'function', detail: CL.cos },
  { label: 'tan', template: 'tan(${x})', type: 'function', detail: CL.tan },
  { label: 'log', template: 'log(${x})', type: 'function', detail: CL.log },
  { label: 'log10', template: 'log10(${x})', type: 'function', detail: CL.log10 },
  { label: 'fmax', template: 'fmax(${a}, ${b})', type: 'function', detail: CL.fmax },
  { label: 'fmin', template: 'fmin(${a}, ${b})', type: 'function', detail: CL.fmin }
]

const CPP_ONLY_STDLIB_SPECS: readonly MemberSpec[] = [
  // iostream
  { label: 'std', type: 'class', detail: CL.std, boost: 2 },
  { label: 'cerr', type: 'variable', detail: CL.cerr, boost: 1 },
  { label: 'endl', type: 'variable', detail: CL.endl, boost: 2 },
  { label: 'getline', template: 'getline(${cin}, ${line})', type: 'function', detail: CL.getline, boost: 2 },
  // containers & string
  { label: 'string', type: 'class', detail: CL.string, boost: 2 },
  { label: 'map', template: 'map<${K}, ${V}>', type: 'class', detail: CL.map, boost: 2 },
  { label: 'unordered_map', template: 'unordered_map<${K}, ${V}>', type: 'class', detail: CL.unordered_map, boost: 1 },
  { label: 'set', template: 'set<${T}>', type: 'class', detail: CL.set, boost: 1 },
  { label: 'pair', template: 'pair<${T1}, ${T2}>', type: 'class', detail: CL.pair, boost: 1 },
  { label: 'queue', template: 'queue<${T}>', type: 'class', detail: CL.queue, boost: 1 },
  { label: 'stack', template: 'stack<${T}>', type: 'class', detail: CL.stack, boost: 1 },
  // algorithm
  { label: 'sort', template: 'sort(${v}.begin(), ${v}.end())', type: 'function', detail: CL.sort, boost: 3 },
  { label: 'reverse', template: 'reverse(${v}.begin(), ${v}.end())', type: 'function', detail: CL.reverse, boost: 2 },
  { label: 'min', template: 'min(${a}, ${b})', type: 'function', detail: CL.min, boost: 2 },
  { label: 'max', template: 'max(${a}, ${b})', type: 'function', detail: CL.max, boost: 2 },
  { label: 'swap', template: 'swap(${a}, ${b})', type: 'function', detail: CL.swap, boost: 2 },
  { label: 'find', template: 'find(${v}.begin(), ${v}.end(), ${val})', type: 'function', detail: CL.find, boost: 1 },
  { label: 'lower_bound', template: 'lower_bound(${v}.begin(), ${v}.end(), ${val})', type: 'function', detail: CL.lower_bound, boost: 1 },
  { label: 'upper_bound', template: 'upper_bound(${v}.begin(), ${v}.end(), ${val})', type: 'function', detail: CL.upper_bound, boost: 1 },
  { label: 'count', template: 'count(${v}.begin(), ${v}.end(), ${val})', type: 'function', detail: CL.count, boost: 1 },
  { label: 'fill', template: 'fill(${v}.begin(), ${v}.end(), ${val})', type: 'function', detail: CL.fill, boost: 1 }
]

const CPP_MEMBER_SPECS: Record<CppKnownType, readonly MemberSpec[]> = {
  vector: [
    { label: 'push_back', template: 'push_back(${val})', type: 'method', detail: CM['vector.push_back'], boost: 4 },
    { label: 'pop_back', template: 'pop_back()', type: 'method', detail: CM['vector.pop_back'], boost: 3 },
    { label: 'size', template: 'size()', type: 'method', detail: CM['vector.size'], boost: 4 },
    { label: 'empty', template: 'empty()', type: 'method', detail: CM['vector.empty'], boost: 3 },
    { label: 'clear', template: 'clear()', type: 'method', detail: CM['vector.clear'], boost: 1 },
    { label: 'front', template: 'front()', type: 'method', detail: CM['vector.front'], boost: 2 },
    { label: 'back', template: 'back()', type: 'method', detail: CM['vector.back'], boost: 2 },
    { label: 'at', template: 'at(${index})', type: 'method', detail: CM['vector.at'], boost: 2 },
    { label: 'begin', template: 'begin()', type: 'method', detail: CM['vector.begin'], boost: 2 },
    { label: 'end', template: 'end()', type: 'method', detail: CM['vector.end'], boost: 2 },
    { label: 'resize', template: 'resize(${n})', type: 'method', detail: CM['vector.resize'], boost: 1 },
    { label: 'reserve', template: 'reserve(${n})', type: 'method', detail: CM['vector.reserve'] },
    { label: 'insert', template: 'insert(${pos}, ${val})', type: 'method', detail: CM['vector.insert'] },
    { label: 'erase', template: 'erase(${pos})', type: 'method', detail: CM['vector.erase'], boost: 1 }
  ],
  string: [
    { label: 'size', template: 'size()', type: 'method', detail: CM['string.size'], boost: 4 },
    { label: 'length', template: 'length()', type: 'method', detail: CM['string.length'], boost: 4 },
    { label: 'empty', template: 'empty()', type: 'method', detail: CM['string.empty'], boost: 3 },
    { label: 'substr', template: 'substr(${pos}, ${len})', type: 'method', detail: CM['string.substr'], boost: 3 },
    { label: 'find', template: 'find(${sub})', type: 'method', detail: CM['string.find'], boost: 3 },
    { label: 'push_back', template: 'push_back(${ch})', type: 'method', detail: CM['string.push_back'], boost: 2 },
    { label: 'pop_back', template: 'pop_back()', type: 'method', detail: CM['string.pop_back'], boost: 1 },
    { label: 'append', template: 'append(${str})', type: 'method', detail: CM['string.append'], boost: 2 },
    { label: 'c_str', template: 'c_str()', type: 'method', detail: CM['string.c_str'], boost: 2 },
    { label: 'clear', template: 'clear()', type: 'method', detail: CM['string.clear'], boost: 1 },
    { label: 'replace', template: 'replace(${pos}, ${len}, ${str})', type: 'method', detail: CM['string.replace'] },
    { label: 'compare', template: 'compare(${other})', type: 'method', detail: CM['string.compare'] }
  ],
  map: [
    { label: 'insert', template: 'insert({${key}, ${val}})', type: 'method', detail: CM['map.insert'], boost: 3 },
    { label: 'find', template: 'find(${key})', type: 'method', detail: CM['map.find'], boost: 4 },
    { label: 'count', template: 'count(${key})', type: 'method', detail: CM['map.count'], boost: 4 },
    { label: 'erase', template: 'erase(${key})', type: 'method', detail: CM['map.erase'], boost: 2 },
    { label: 'size', template: 'size()', type: 'method', detail: CM['map.size'], boost: 3 },
    { label: 'empty', template: 'empty()', type: 'method', detail: CM['map.empty'], boost: 2 },
    { label: 'clear', template: 'clear()', type: 'method', detail: CM['map.clear'], boost: 1 },
    { label: 'begin', template: 'begin()', type: 'method', detail: CM['map.begin'], boost: 1 },
    { label: 'end', template: 'end()', type: 'method', detail: CM['map.end'], boost: 1 },
    { label: 'at', template: 'at(${key})', type: 'method', detail: CM['map.at'], boost: 2 }
  ]
}

const CPP_MEMBER_COMPLETIONS: Record<CppKnownType, readonly Completion[]> = {
  vector: CPP_MEMBER_SPECS.vector.map(toMemberCompletion),
  string: CPP_MEMBER_SPECS.string.map(toMemberCompletion),
  map: CPP_MEMBER_SPECS.map.map(toMemberCompletion)
}

const STD_NS_COMPLETIONS: readonly Completion[] = [
  { label: 'cout', type: 'variable', detail: CS.cout, boost: 4 },
  { label: 'cin', type: 'variable', detail: CS.cin, boost: 4 },
  { label: 'vector', template: 'vector<${T}>', type: 'class', detail: CS.vector, boost: 4 },
  ...CPP_ONLY_STDLIB_SPECS.filter((s) => s.label !== 'std')
].map((spec) => (typeof spec === 'object' && 'template' in spec ? toMemberCompletion(spec as MemberSpec) : spec))

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 文档是否缺少指定 C/C++ 标准头文件（忽略注释中的 #include；自动识别兼容别名与 bits/stdc++.h） */
export function needsCppHeader(doc: string, header: string, aliases: readonly string[] = []): boolean {
  const clean = stripCStyleComments(doc)
  const accepted = [header, ...aliases, 'bits/stdc++.h']
  for (const h of accepted) {
    const re = new RegExp(`^[ \\t]*#[ \\t]*include[ \\t]*[<"]${escapeRegex(h)}[>"]`, 'm')
    if (re.test(clean)) return false
  }
  return true
}

/** 计算新 #include 行应插入的偏移量（接在文档顶部已有 #include 之后，否则文件首） */
export function cppIncludeInsertPos(doc: string): number {
  const clean = stripCStyleComments(doc)
  const re = /^[ \t]*#[ \t]*include[ \t]*[<"][^>"\r\n]+[>"][ \t]*(?:\r?\n)/gm
  let lastEnd = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(clean)) !== null) {
    lastEnd = m.index + m[0].length
  }
  return lastEnd
}

function hasUsingNamespaceStd(doc: string): boolean {
  const clean = stripCStyleCommentsAndStrings(doc)
  return /^\s*using\s+namespace\s+std\s*;/m.test(clean)
}

export const applyPrintfSnippet = makeHeaderSnippetApply({
  headerLine: '#include <stdio.h>\n',
  needsHeader: (doc) => needsCppHeader(doc, 'stdio.h', ['cstdio']),
  insertPos: cppIncludeInsertPos,
  bodyTemplate: 'printf("${}\\n"${});'
})

export const applyScanfSnippet = makeHeaderSnippetApply({
  headerLine: '#include <stdio.h>\n',
  needsHeader: (doc) => needsCppHeader(doc, 'stdio.h', ['cstdio']),
  insertPos: cppIncludeInsertPos,
  bodyTemplate: 'scanf("${}", &${});'
})

export const applyCoutSnippet = makeHeaderSnippetApply({
  headerLine: '#include <iostream>\n',
  needsHeader: (doc) => needsCppHeader(doc, 'iostream'),
  insertPos: cppIncludeInsertPos,
  bodyTemplate: (doc) =>
    hasUsingNamespaceStd(doc) ? 'cout << ${} << endl;' : 'std::cout << ${} << std::endl;'
})

export const applyCinSnippet = makeHeaderSnippetApply({
  headerLine: '#include <iostream>\n',
  needsHeader: (doc) => needsCppHeader(doc, 'iostream'),
  insertPos: cppIncludeInsertPos,
  bodyTemplate: (doc) => (hasUsingNamespaceStd(doc) ? 'cin >> ${};' : 'std::cin >> ${};')
})

export const applyVectorSnippet = makeHeaderSnippetApply({
  headerLine: '#include <vector>\n',
  needsHeader: (doc) => needsCppHeader(doc, 'vector'),
  insertPos: cppIncludeInsertPos,
  bodyTemplate: (doc) => (hasUsingNamespaceStd(doc) ? 'vector<${int}> ${v};${}' : 'std::vector<${int}> ${v};${}')
})

const COMMON_C_SNIPPETS: readonly Completion[] = [
  snippetCompletion('for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n\t${}\n}', {
    label: 'for',
    type: 'snippet',
    detail: CS.for,
    boost: 4
  }),
  snippetCompletion('while (${cond}) {\n\t${}\n}', {
    label: 'while',
    type: 'snippet',
    detail: CS.while,
    boost: 3
  }),
  snippetCompletion('if (${cond}) {\n\t${}\n}', {
    label: 'if',
    type: 'snippet',
    detail: CS.if,
    boost: 3
  }),
  {
    label: 'printf',
    type: 'snippet',
    detail: CS.printf,
    boost: 4,
    apply: applyPrintfSnippet
  },
  {
    label: 'scanf',
    type: 'snippet',
    detail: CS.scanf,
    boost: 4,
    apply: applyScanfSnippet
  },
  snippetCompletion('struct ${Name} {\n\t${}\n};', {
    label: 'struct',
    type: 'snippet',
    detail: CS.struct,
    boost: 3
  })
]

/** C 模式代码片段清单 */
export const C_SNIPPET_COMPLETIONS: readonly Completion[] = [
  snippetCompletion('int main(void) {\n\t${}\n\treturn 0;\n}', {
    label: 'main',
    type: 'snippet',
    detail: CS.main,
    boost: 4
  }),
  ...COMMON_C_SNIPPETS
]

/** C++ 模式代码片段清单 */
export const CPP_SNIPPET_COMPLETIONS: readonly Completion[] = [
  snippetCompletion('int main() {\n\t${}\n\treturn 0;\n}', {
    label: 'main',
    type: 'snippet',
    detail: CS.main,
    boost: 4
  }),
  ...COMMON_C_SNIPPETS,
  {
    label: 'cout',
    type: 'snippet',
    detail: CS.cout,
    boost: 4,
    apply: applyCoutSnippet
  },
  {
    label: 'cin',
    type: 'snippet',
    detail: CS.cin,
    boost: 4,
    apply: applyCinSnippet
  },
  snippetCompletion('class ${Name} {\npublic:\n\t${}\n};', {
    label: 'class',
    type: 'snippet',
    detail: CS.class,
    boost: 3
  }),
  {
    label: 'vector',
    type: 'snippet',
    detail: CS.vector,
    boost: 4,
    apply: applyVectorSnippet
  }
]

const C_KEYWORD_COMPLETIONS: readonly Completion[] = C_KEYWORDS.map((kw) => ({
  label: kw,
  type: 'keyword',
  detail: CK[kw],
  boost: 0
}))

const CPP_ONLY_KEYWORD_COMPLETIONS: readonly Completion[] = CPP_ONLY_KEYWORDS.map((kw) => ({
  label: kw,
  type: 'keyword',
  detail: CK[kw],
  boost: 0
}))

const C_STDLIB_COMPLETIONS: readonly Completion[] = C_STDLIB_SPECS.map(toMemberCompletion)
const CPP_ONLY_STDLIB_COMPLETIONS: readonly Completion[] = CPP_ONLY_STDLIB_SPECS.map(toMemberCompletion)

const C_STATIC_COMPLETIONS: readonly Completion[] = [
  ...C_SNIPPET_COMPLETIONS,
  ...C_STDLIB_COMPLETIONS,
  ...C_KEYWORD_COMPLETIONS
]

const CPP_STATIC_COMPLETIONS: readonly Completion[] = [
  ...CPP_SNIPPET_COMPLETIONS,
  ...C_STDLIB_COMPLETIONS,
  ...CPP_ONLY_STDLIB_COMPLETIONS,
  ...C_KEYWORD_COMPLETIONS,
  ...CPP_ONLY_KEYWORD_COMPLETIONS
]

const C_STATIC_LABELS = new Set<string>(C_STATIC_COMPLETIONS.map((c) => c.label))
const CPP_STATIC_LABELS = new Set<string>(CPP_STATIC_COMPLETIONS.map((c) => c.label))

const CPP_DECL_TYPE_MAP: Record<string, CppKnownType> = {
  vector: 'vector',
  string: 'string',
  map: 'map',
  unordered_map: 'map'
}

/** 轻量推断 C++ 文档中声明的 vector / string / map / unordered_map 变量类型 */
export function inferCppVarTypes(doc: string): Map<string, CppKnownType> {
  const clean = stripCStyleCommentsAndStrings(doc)
  const map = new Map<string, CppKnownType>()
  const re =
    /(?:^|[^\w:])(?:std::)?(vector|string|map|unordered_map)(?:\s*<[^;={}()]+>)?(?:\s*[*&]+)?(?!\s*\[)\s+([A-Za-z_]\w*)(?!\s*\[)\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(clean)) !== null) {
    const [, rawType, name] = m
    if (ALL_CPP_KEYWORD_SET.has(name) || rawType === name) continue
    const known = CPP_DECL_TYPE_MAP[rawType]
    if (known) map.set(name, known)
  }
  return map
}

/** 扫描 C / C++ 文档中的自定义标识符（跳过注释、字符串、#include 头文件名及静态词表） */
export function extractCppIdentifiers(doc: string, lang: CppDialect, excludeWord?: string): string[] {
  const clean = stripCStyleCommentsAndStrings(doc).replace(/^[ \t]*#[ \t]*include[ \t]*<[^>\n]*>/gm, '')
  const staticLabels = lang === 'cpp' ? CPP_STATIC_LABELS : C_STATIC_LABELS
  return extractIdentifiersFromClean(clean, staticLabels, excludeWord)
}

/** 纯函数版 C / C++ 补全收集器，供 CompletionSource 与 Vitest 单测共用 */
export function collectCppCompletions(
  doc: string,
  pos: number,
  lang: CppDialect,
  explicit = false
): CompletionResult | null {
  const lineStart = doc.lastIndexOf('\n', pos - 1) + 1
  const lineBefore = doc.slice(lineStart, pos)

  if (lang === 'cpp') {
    // 1. std:: 命名空间补全
    const stdMatch = /(?:^|[^\w:])std::([A-Za-z_]\w*)?$/.exec(lineBefore)
    if (stdMatch) {
      const prefix = stdMatch[1] ?? ''
      return { from: pos - prefix.length, options: STD_NS_COMPLETIONS, validFor: /^\w*$/ }
    }

    // 2. C++ 容器 / string 成员访问补全（支持 . 与 ->）
    const memberMatch = /(?:^|[^\w])([A-Za-z_]\w*)\s*(?:\.|->)\s*([A-Za-z_]\w*)?$/.exec(lineBefore)
    if (memberMatch) {
      const receiver = memberMatch[1]
      const prefix = memberMatch[2] ?? ''
      const known = inferCppVarTypes(doc).get(receiver)
      if (known) {
        return { from: pos - prefix.length, options: CPP_MEMBER_COMPLETIONS[known], validFor: /^\w*$/ }
      }
      return null
    }
  } else {
    // C 模式下 `.` / `->` 后不弹出顶层关键字/函数，避免干扰结构体字段输入
    if (/(?:\.|->)\s*([A-Za-z_]\w*)?$/.test(lineBefore)) {
      return null
    }
  }

  // 3. 词前缀补全：片段 + 标准库 + 关键字 + 当前文档符号
  const wordMatch = /([A-Za-z_]\w*)$/.exec(lineBefore)
  if (!wordMatch && !explicit) return null

  const prefix = wordMatch ? wordMatch[1] : ''
  const from = pos - prefix.length
  const staticOptions = lang === 'cpp' ? CPP_STATIC_COMPLETIONS : C_STATIC_COMPLETIONS
  const docOptions = toDocIdentifierCompletions(extractCppIdentifiers(doc, lang, prefix))

  return {
    from,
    options: [...staticOptions, ...docOptions],
    validFor: /^\w*$/
  }
}

const CPP_SUPPRESS_NODES = ['LineComment', 'BlockComment', 'String', 'RawString', 'CharLiteral', 'SystemLibString']

/** C 补全源（注释和字符串内不弹出） */
export const cCompletionSource: CompletionSource = ifNotIn(
  CPP_SUPPRESS_NODES,
  (context: CompletionContext) => collectCppCompletions(context.state.doc.toString(), context.pos, 'c', context.explicit)
)

/** C++ 补全源（注释和字符串内不弹出） */
export const cppCompletionSource: CompletionSource = ifNotIn(
  CPP_SUPPRESS_NODES,
  (context: CompletionContext) =>
    collectCppCompletions(context.state.doc.toString(), context.pos, 'cpp', context.explicit)
)

/** 按语言方言返回 C 或 C++ 补全扩展 */
export function cppCompletionExtension(lang: CppDialect): Extension {
  return buildCompletionExtension(lang === 'cpp' ? cppCompletionSource : cCompletionSource)
}
