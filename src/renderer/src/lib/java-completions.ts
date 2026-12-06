/**
 * Java 本地补全与代码片段（J4）。
 *
 * 设计原则：
 * - 纯本地计算、零网络、零新依赖，仅在编辑器语言为 Java 时挂入（通过 languageExtension）。
 * - 拆分纯函数（inferJavaVarTypes / extractDocIdentifiers / collectJavaCompletions）以便
 *   Vitest 在纯 Node 环境下直接测试，不依赖 DOM。
 * - 所有中文说明与徽标文案统一从 copy.ts 的 EDITOR_IDE 读取。
 */
import {
  acceptCompletion,
  autocompletion,
  ifNotIn,
  snippet,
  snippetCompletion
} from '@codemirror/autocomplete'
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete'
import { Prec } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import type { EditorView } from '@codemirror/view'
import { EDITOR_IDE } from './copy'

export type JavaKnownType = 'Scanner' | 'String' | 'ArrayList' | 'HashMap'
export type JavaBadgeKind = keyof typeof EDITOR_IDE.BADGE

interface MemberSpec {
  label: string
  template?: string
  type: JavaBadgeKind
  detail: string
  boost?: number
}

const JAVA_KEYWORDS: readonly (keyof typeof EDITOR_IDE.KEYWORD)[] = [
  'public', 'private', 'protected', 'class', 'interface', 'extends', 'implements',
  'static', 'final', 'void', 'int', 'long', 'double', 'float', 'boolean', 'char',
  'byte', 'short', 'new', 'return', 'if', 'else', 'for', 'while', 'do', 'switch',
  'case', 'default', 'break', 'continue', 'try', 'catch', 'finally', 'throw',
  'throws', 'import', 'package', 'this', 'super', 'true', 'false', 'null', 'instanceof'
]

const JAVA_CLASSES: readonly (keyof typeof EDITOR_IDE.CLASS)[] = [
  'String', 'System', 'Scanner', 'Math', 'Arrays', 'ArrayList', 'HashMap',
  'List', 'Map', 'Integer', 'Double', 'Character', 'StringBuilder',
  'Collections', 'Object', 'Exception'
]

const KEYWORD_SET = new Set<string>(JAVA_KEYWORDS)
const CLASS_SET = new Set<string>(JAVA_CLASSES)

const M = EDITOR_IDE.MEMBER

const MEMBER_SPECS: Record<'System' | 'System.out' | 'Math' | 'Arrays' | JavaKnownType, readonly MemberSpec[]> = {
  System: [
    { label: 'out', type: 'variable', detail: M['System.out'], boost: 3 },
    { label: 'in', type: 'variable', detail: M['System.in'], boost: 2 },
    { label: 'err', type: 'variable', detail: M['System.err'], boost: 1 },
    { label: 'currentTimeMillis', template: 'currentTimeMillis()', type: 'method', detail: M['System.currentTimeMillis'] },
    { label: 'exit', template: 'exit(${0})', type: 'method', detail: M['System.exit'] }
  ],
  'System.out': [
    { label: 'println', template: 'println(${})', type: 'method', detail: M['out.println'], boost: 3 },
    { label: 'print', template: 'print(${})', type: 'method', detail: M['out.print'], boost: 2 },
    { label: 'printf', template: 'printf("${}", ${})', type: 'method', detail: M['out.printf'], boost: 1 }
  ],
  Scanner: [
    { label: 'nextInt', template: 'nextInt()', type: 'method', detail: M['Scanner.nextInt'], boost: 4 },
    { label: 'nextLine', template: 'nextLine()', type: 'method', detail: M['Scanner.nextLine'], boost: 3 },
    { label: 'next', template: 'next()', type: 'method', detail: M['Scanner.next'], boost: 3 },
    { label: 'nextDouble', template: 'nextDouble()', type: 'method', detail: M['Scanner.nextDouble'], boost: 2 },
    { label: 'nextLong', template: 'nextLong()', type: 'method', detail: M['Scanner.nextLong'], boost: 2 },
    { label: 'hasNext', template: 'hasNext()', type: 'method', detail: M['Scanner.hasNext'], boost: 1 },
    { label: 'hasNextInt', template: 'hasNextInt()', type: 'method', detail: M['Scanner.hasNextInt'], boost: 1 },
    { label: 'hasNextLine', template: 'hasNextLine()', type: 'method', detail: M['Scanner.hasNextLine'], boost: 1 },
    { label: 'close', template: 'close()', type: 'method', detail: M['Scanner.close'] }
  ],
  String: [
    { label: 'length', template: 'length()', type: 'method', detail: M['String.length'], boost: 4 },
    { label: 'charAt', template: 'charAt(${index})', type: 'method', detail: M['String.charAt'], boost: 3 },
    { label: 'substring', template: 'substring(${begin}, ${end})', type: 'method', detail: M['String.substring'], boost: 3 },
    { label: 'equals', template: 'equals(${other})', type: 'method', detail: M['String.equals'], boost: 3 },
    { label: 'equalsIgnoreCase', template: 'equalsIgnoreCase(${other})', type: 'method', detail: M['String.equalsIgnoreCase'], boost: 2 },
    { label: 'indexOf', template: 'indexOf(${str})', type: 'method', detail: M['String.indexOf'], boost: 2 },
    { label: 'contains', template: 'contains(${str})', type: 'method', detail: M['String.contains'], boost: 2 },
    { label: 'toUpperCase', template: 'toUpperCase()', type: 'method', detail: M['String.toUpperCase'], boost: 1 },
    { label: 'toLowerCase', template: 'toLowerCase()', type: 'method', detail: M['String.toLowerCase'], boost: 1 },
    { label: 'trim', template: 'trim()', type: 'method', detail: M['String.trim'], boost: 1 },
    { label: 'split', template: 'split("${sep}")', type: 'method', detail: M['String.split'], boost: 1 },
    { label: 'isEmpty', template: 'isEmpty()', type: 'method', detail: M['String.isEmpty'], boost: 1 },
    { label: 'replace', template: 'replace(${target}, ${replacement})', type: 'method', detail: M['String.replace'] },
    { label: 'startsWith', template: 'startsWith(${prefix})', type: 'method', detail: M['String.startsWith'] },
    { label: 'endsWith', template: 'endsWith(${suffix})', type: 'method', detail: M['String.endsWith'] }
  ],
  Math: [
    { label: 'max', template: 'max(${a}, ${b})', type: 'method', detail: M['Math.max'], boost: 3 },
    { label: 'min', template: 'min(${a}, ${b})', type: 'method', detail: M['Math.min'], boost: 3 },
    { label: 'abs', template: 'abs(${x})', type: 'method', detail: M['Math.abs'], boost: 3 },
    { label: 'pow', template: 'pow(${a}, ${b})', type: 'method', detail: M['Math.pow'], boost: 2 },
    { label: 'sqrt', template: 'sqrt(${x})', type: 'method', detail: M['Math.sqrt'], boost: 2 },
    { label: 'random', template: 'random()', type: 'method', detail: M['Math.random'], boost: 1 },
    { label: 'round', template: 'round(${x})', type: 'method', detail: M['Math.round'], boost: 1 },
    { label: 'floor', template: 'floor(${x})', type: 'method', detail: M['Math.floor'] },
    { label: 'ceil', template: 'ceil(${x})', type: 'method', detail: M['Math.ceil'] }
  ],
  Arrays: [
    { label: 'sort', template: 'sort(${arr})', type: 'method', detail: M['Arrays.sort'], boost: 3 },
    { label: 'toString', template: 'toString(${arr})', type: 'method', detail: M['Arrays.toString'], boost: 3 },
    { label: 'fill', template: 'fill(${arr}, ${val})', type: 'method', detail: M['Arrays.fill'], boost: 2 },
    { label: 'asList', template: 'asList(${items})', type: 'method', detail: M['Arrays.asList'], boost: 1 },
    { label: 'copyOf', template: 'copyOf(${arr}, ${newLength})', type: 'method', detail: M['Arrays.copyOf'], boost: 1 }
  ],
  ArrayList: [
    { label: 'add', template: 'add(${item})', type: 'method', detail: M['ArrayList.add'], boost: 4 },
    { label: 'get', template: 'get(${index})', type: 'method', detail: M['ArrayList.get'], boost: 4 },
    { label: 'set', template: 'set(${index}, ${item})', type: 'method', detail: M['ArrayList.set'], boost: 2 },
    { label: 'remove', template: 'remove(${index})', type: 'method', detail: M['ArrayList.remove'], boost: 3 },
    { label: 'size', template: 'size()', type: 'method', detail: M['ArrayList.size'], boost: 4 },
    { label: 'contains', template: 'contains(${item})', type: 'method', detail: M['ArrayList.contains'], boost: 2 },
    { label: 'isEmpty', template: 'isEmpty()', type: 'method', detail: M['ArrayList.isEmpty'], boost: 2 },
    { label: 'clear', template: 'clear()', type: 'method', detail: M['ArrayList.clear'], boost: 1 },
    { label: 'indexOf', template: 'indexOf(${item})', type: 'method', detail: M['ArrayList.indexOf'], boost: 1 }
  ],
  HashMap: [
    { label: 'put', template: 'put(${key}, ${value})', type: 'method', detail: M['HashMap.put'], boost: 4 },
    { label: 'get', template: 'get(${key})', type: 'method', detail: M['HashMap.get'], boost: 4 },
    { label: 'getOrDefault', template: 'getOrDefault(${key}, ${defaultValue})', type: 'method', detail: M['HashMap.getOrDefault'], boost: 3 },
    { label: 'containsKey', template: 'containsKey(${key})', type: 'method', detail: M['HashMap.containsKey'], boost: 3 },
    { label: 'containsValue', template: 'containsValue(${value})', type: 'method', detail: M['HashMap.containsValue'], boost: 1 },
    { label: 'remove', template: 'remove(${key})', type: 'method', detail: M['HashMap.remove'], boost: 2 },
    { label: 'size', template: 'size()', type: 'method', detail: M['HashMap.size'], boost: 3 },
    { label: 'keySet', template: 'keySet()', type: 'method', detail: M['HashMap.keySet'], boost: 2 },
    { label: 'values', template: 'values()', type: 'method', detail: M['HashMap.values'], boost: 1 },
    { label: 'entrySet', template: 'entrySet()', type: 'method', detail: M['HashMap.entrySet'], boost: 2 },
    { label: 'isEmpty', template: 'isEmpty()', type: 'method', detail: M['HashMap.isEmpty'], boost: 2 },
    { label: 'clear', template: 'clear()', type: 'method', detail: M['HashMap.clear'], boost: 1 }
  ]
}

const SCANNER_IMPORT_LINE = 'import java.util.Scanner;\n'
const SCANNER_SNIPPET_BODY = 'Scanner ${sc} = new Scanner(System.in);${}'
const applyScannerBody = snippet(SCANNER_SNIPPET_BODY)
const applyScannerWithImportAtHead = snippet(`${SCANNER_IMPORT_LINE}${SCANNER_SNIPPET_BODY}`)

/** 用等长空格抹去注释和字符串，避免正则扫描被注释/字面量误导 */
export function stripCommentsAndStrings(doc: string): string {
  return doc.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (m) =>
    m.replace(/[^\n]/g, ' ')
  )
}

/** 文档顶部是否缺少 java.util.Scanner 导入 */
export function needsScannerImport(doc: string): boolean {
  const clean = stripCommentsAndStrings(doc)
  return !/^\s*import\s+java\.util\.(?:Scanner|\*)\s*;/m.test(clean)
}

/** 计算 `import java.util.Scanner;\n` 应插入的偏移量（package 声明之后，否则文件首） */
export function scannerImportInsertPos(doc: string): number {
  const clean = stripCommentsAndStrings(doc)
  const pkg = /^[ \t]*package\s+[\w.]+[ \t]*;[ \t]*(?:\r?\n)?/m.exec(clean)
  return pkg ? pkg.index + pkg[0].length : 0
}

/** 展开 scanner 片段，并在顶部缺失时自动补全 import java.util.Scanner; */
export function applyScannerSnippet(
  view: EditorView,
  completion: Completion,
  from: number,
  to: number
): void {
  const doc = view.state.doc.toString()
  if (!needsScannerImport(doc)) {
    applyScannerBody(view, completion, from, to)
    return
  }
  const rawPos = scannerImportInsertPos(doc)
  const importPos = rawPos <= from ? rawPos : 0
  if (importPos === from) {
    applyScannerWithImportAtHead(view, completion, from, to)
    return
  }
  view.dispatch({
    changes: { from: importPos, insert: SCANNER_IMPORT_LINE },
    userEvent: 'input.complete'
  })
  const shift = SCANNER_IMPORT_LINE.length
  applyScannerBody(view, completion, from + shift, to + shift)
}

function toMemberCompletion(spec: MemberSpec): Completion {
  const base: Completion = {
    label: spec.label,
    type: spec.type,
    detail: spec.detail,
    boost: spec.boost
  }
  return spec.template ? snippetCompletion(spec.template, base) : base
}

const MEMBER_COMPLETIONS: Record<keyof typeof MEMBER_SPECS, readonly Completion[]> = {
  System: MEMBER_SPECS.System.map(toMemberCompletion),
  'System.out': MEMBER_SPECS['System.out'].map(toMemberCompletion),
  Scanner: MEMBER_SPECS.Scanner.map(toMemberCompletion),
  String: MEMBER_SPECS.String.map(toMemberCompletion),
  Math: MEMBER_SPECS.Math.map(toMemberCompletion),
  Arrays: MEMBER_SPECS.Arrays.map(toMemberCompletion),
  ArrayList: MEMBER_SPECS.ArrayList.map(toMemberCompletion),
  HashMap: MEMBER_SPECS.HashMap.map(toMemberCompletion)
}

/** Java 代码片段清单 */
export const JAVA_SNIPPET_COMPLETIONS: readonly Completion[] = [
  snippetCompletion('public static void main(String[] args) {\n\t${}\n}', {
    label: 'main',
    type: 'snippet',
    detail: EDITOR_IDE.SNIPPET.main,
    boost: 4
  }),
  snippetCompletion('System.out.println(${});', {
    label: 'sout',
    type: 'snippet',
    detail: EDITOR_IDE.SNIPPET.sout,
    boost: 4
  }),
  snippetCompletion('System.out.printf("${}", ${});', {
    label: 'souf',
    type: 'snippet',
    detail: EDITOR_IDE.SNIPPET.souf,
    boost: 3
  }),
  snippetCompletion('for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n\t${}\n}', {
    label: 'fori',
    type: 'snippet',
    detail: EDITOR_IDE.SNIPPET.fori,
    boost: 4
  }),
  snippetCompletion('for (${Type} ${item} : ${list}) {\n\t${}\n}', {
    label: 'foreach',
    type: 'snippet',
    detail: EDITOR_IDE.SNIPPET.foreach,
    boost: 3
  }),
  snippetCompletion('if (${cond}) {\n\t${}\n}', {
    label: 'if',
    type: 'snippet',
    detail: EDITOR_IDE.SNIPPET.if,
    boost: 2
  }),
  snippetCompletion('if (${cond}) {\n\t${}\n} else {\n\t${}\n}', {
    label: 'ifelse',
    type: 'snippet',
    detail: EDITOR_IDE.SNIPPET.ifelse,
    boost: 3
  }),
  snippetCompletion('while (${cond}) {\n\t${}\n}', {
    label: 'while',
    type: 'snippet',
    detail: EDITOR_IDE.SNIPPET.while,
    boost: 2
  }),
  {
    label: 'scanner',
    type: 'snippet',
    detail: EDITOR_IDE.SNIPPET.scanner,
    boost: 4,
    apply: applyScannerSnippet
  },
  snippetCompletion('public class ${Name} {\n\t${}\n}', {
    label: 'class',
    type: 'snippet',
    detail: EDITOR_IDE.SNIPPET.class,
    boost: 2
  }),
  snippetCompletion('public static ${void} ${name}(${}) {\n\t${}\n}', {
    label: 'method',
    type: 'snippet',
    detail: EDITOR_IDE.SNIPPET.method,
    boost: 3
  })
]

const KEYWORD_COMPLETIONS: readonly Completion[] = JAVA_KEYWORDS.map((kw) => ({
  label: kw,
  type: 'keyword',
  detail: EDITOR_IDE.KEYWORD[kw],
  boost: 0
}))

const CLASS_COMPLETIONS: readonly Completion[] = JAVA_CLASSES.map((cls) => ({
  label: cls,
  type: 'class',
  detail: EDITOR_IDE.CLASS[cls],
  boost: 1
}))

const STATIC_WORD_COMPLETIONS: readonly Completion[] = [
  ...JAVA_SNIPPET_COMPLETIONS,
  ...CLASS_COMPLETIONS,
  ...KEYWORD_COMPLETIONS
]

const STATIC_LABELS = new Set<string>(STATIC_WORD_COMPLETIONS.map((c) => c.label))

const DECL_TYPE_MAP: Record<string, JavaKnownType> = {
  Scanner: 'Scanner',
  String: 'String',
  ArrayList: 'ArrayList',
  List: 'ArrayList',
  HashMap: 'HashMap',
  Map: 'HashMap'
}

/**
 * 轻量推断文档中已声明的常见 Java 变量类型（Scanner / String / ArrayList / List / HashMap / Map）。
 * 跳过数组声明（如 `String[] args`），避免把数组当成单对象补全。
 */
export function inferJavaVarTypes(doc: string): Map<string, JavaKnownType> {
  const clean = stripCommentsAndStrings(doc)
  const map = new Map<string, JavaKnownType>()
  // 匹配 `Type var` 或 `Type<...> var`，排除 `Type[] var` 与方法调用 `new Type(...)`
  const re = /\b(Scanner|String|ArrayList|List|HashMap|Map)(?:\s*<[^;={}()]+>)?(?!\s*\[)\s+([A-Za-z_$][\w$]*)\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(clean)) !== null) {
    const [, rawType, name] = m
    if (KEYWORD_SET.has(name) || CLASS_SET.has(name)) continue
    const known = DECL_TYPE_MAP[rawType]
    if (known) map.set(name, known)
  }
  return map
}

/** 扫描当前文档中出现的标识符（去重，排除关键字、常见类名及正在输入的半截词） */
export function extractDocIdentifiers(doc: string, excludeWord?: string): string[] {
  const clean = stripCommentsAndStrings(doc)
  const seen = new Set<string>()
  const out: string[] = []
  const re = /\b[A-Za-z_$][\w$]{1,}\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(clean)) !== null) {
    const word = m[0]
    if (word === excludeWord || STATIC_LABELS.has(word) || seen.has(word)) continue
    seen.add(word)
    out.push(word)
  }
  return out
}

/** 纯函数版 Java 补全收集器，供 CompletionSource 与 Vitest 单测共用 */
export function collectJavaCompletions(
  doc: string,
  pos: number,
  explicit = false
): CompletionResult | null {
  const lineStart = doc.lastIndexOf('\n', pos - 1) + 1
  const lineBefore = doc.slice(lineStart, pos)

  // 1. 成员访问补全：System.out. / Math. / Arrays. / 已声明变量.
  const memberMatch = /(?:^|[^\w$])(System\.out|[A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)?$/.exec(lineBefore)
  if (memberMatch) {
    const receiver = memberMatch[1]
    const prefix = memberMatch[2] ?? ''
    const from = pos - prefix.length

    if (receiver === 'System' || receiver === 'System.out' || receiver === 'Math' || receiver === 'Arrays') {
      return { from, options: MEMBER_COMPLETIONS[receiver], validFor: /^[\w$]*$/ }
    }
    const varTypes = inferJavaVarTypes(doc)
    const known = varTypes.get(receiver)
    if (known) {
      return { from, options: MEMBER_COMPLETIONS[known], validFor: /^[\w$]*$/ }
    }
    return null
  }

  // 2. 词前缀补全：片段 + 常用类 + 关键字 + 当前文档标识符
  const wordMatch = /([A-Za-z_$][\w$]*)$/.exec(lineBefore)
  if (!wordMatch && !explicit) return null

  const prefix = wordMatch ? wordMatch[1] : ''
  const from = pos - prefix.length
  const docIdents = extractDocIdentifiers(doc, prefix)
  const docOptions: Completion[] = docIdents.map((label) => ({
    label,
    type: 'variable',
    detail: EDITOR_IDE.DOC_IDENT,
    boost: -1
  }))

  return {
    from,
    options: [...STATIC_WORD_COMPLETIONS, ...docOptions],
    validFor: /^[\w$]*$/
  }
}

/** 挂到 CodeMirror 的 Java 补全源（注释和字符串内不打扰） */
export const javaCompletionSource: CompletionSource = ifNotIn(
  ['LineComment', 'BlockComment', 'StringLiteral', 'TextBlock', 'CharacterLiteral'],
  (context: CompletionContext) => collectJavaCompletions(context.state.doc.toString(), context.pos, context.explicit)
)

/** 把补全项 type 映射到中文类型标签 */
export function badgeKindOf(type?: string): JavaBadgeKind {
  if (type === 'keyword' || type === 'snippet' || type === 'method' || type === 'class' || type === 'variable') {
    return type
  }
  return 'variable'
}

/** Java 补全扩展（只在 Java 模式下挂入） */
export function javaCompletionExtension(): Extension {
  return [
    autocompletion({
      override: [javaCompletionSource],
      icons: false,
      interactionDelay: 0,
      activateOnTypingDelay: 40,
      addToOptions: [
        {
          position: 20,
          render(completion) {
            const kind = badgeKindOf(completion.type)
            const span = document.createElement('span')
            span.className = `cm-mi-badge cm-mi-badge-${kind}`
            span.textContent = EDITOR_IDE.BADGE[kind]
            return span
          }
        }
      ]
    }),
    // 补全弹层打开时 Tab 直接接受补全；弹层关闭时返回 false，交给 snippet 跳位或缩进
    Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }]))
  ]
}
