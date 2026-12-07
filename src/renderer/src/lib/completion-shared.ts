/**
 * 编辑器本地补全公共工具（Java / C / C++ / Python 共用）。
 *
 * 从 java-completions.ts 抽取，统一管理：
 * - 选项样式分类与 Tab 接受补全的扩展装配；
 * - 成员/函数补全项构造；
 * - C 风格注释与字符串擦除、文档标识符收集；
 * - 片段展开时在文件头自动补全 import / #include。
 */
import {
  acceptCompletion,
  autocompletion,
  snippet,
  snippetCompletion
} from '@codemirror/autocomplete'
import type { Completion, CompletionSource } from '@codemirror/autocomplete'
import { Prec } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import type { EditorView } from '@codemirror/view'
import { EDITOR_IDE } from './copy'

export type CompletionBadgeKind = 'keyword' | 'snippet' | 'method' | 'function' | 'class' | 'variable'

export interface MemberSpec {
  label: string
  template?: string
  type: CompletionBadgeKind
  detail: string
  boost?: number
}

/** 用等长空格抹去 C 风格注释与字符串，保留换行以维持偏移一致 */
export function stripCStyleCommentsAndStrings(doc: string): string {
  return doc.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (m) =>
    m.replace(/[^\n]/g, ' ')
  )
}

/** 仅抹去 C 风格注释（保留字符串与 #include 行） */
export function stripCStyleComments(doc: string): string {
  return doc.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

/** 把成员或函数定义转为 CodeMirror Completion（含可选 snippet 模板） */
export function toMemberCompletion(spec: MemberSpec): Completion {
  const base: Completion = {
    label: spec.label,
    type: spec.type,
    detail: spec.detail,
    boost: spec.boost
  }
  return spec.template ? snippetCompletion(spec.template, base) : base
}

/** 从已清理注释/字符串的文本中扫描去重标识符 */
export function extractIdentifiersFromClean(
  clean: string,
  staticLabels: ReadonlySet<string>,
  excludeWord?: string,
  pattern: RegExp = /\b[A-Za-z_]\w{1,}\b/g
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)
  let m: RegExpExecArray | null
  while ((m = re.exec(clean)) !== null) {
    const word = m[0]
    if (word === excludeWord || staticLabels.has(word) || seen.has(word)) continue
    seen.add(word)
    out.push(word)
  }
  return out
}

/** 把当前文档扫描到的标识符转为补全项 */
export function toDocIdentifierCompletions(idents: readonly string[]): Completion[] {
  return idents.map((label) => ({
    label,
    type: 'variable',
    detail: EDITOR_IDE.DOC_IDENT,
    boost: -1
  }))
}

export interface HeaderSnippetOptions {
  headerLine: string
  needsHeader: (doc: string) => boolean
  insertPos: (doc: string) => number
  bodyTemplate: string | ((doc: string) => string)
}

/** 构造「展开片段 + 顶部缺头文件/导入时自动补全」的 apply 函数 */
export function makeHeaderSnippetApply(
  opts: HeaderSnippetOptions
): (view: EditorView, completion: Completion, from: number, to: number) => void {
  const staticBody = typeof opts.bodyTemplate === 'string' ? snippet(opts.bodyTemplate) : null
  const staticWithHeader =
    typeof opts.bodyTemplate === 'string' ? snippet(`${opts.headerLine}${opts.bodyTemplate}`) : null

  return (view, completion, from, to) => {
    const doc = view.state.doc.toString()
    const applyBody = staticBody ?? snippet((opts.bodyTemplate as (d: string) => string)(doc))
    if (!opts.needsHeader(doc)) {
      applyBody(view, completion, from, to)
      return
    }
    const rawPos = opts.insertPos(doc)
    const headerPos = rawPos <= from ? rawPos : 0
    if (headerPos === from) {
      const applyBoth =
        staticWithHeader ?? snippet(`${opts.headerLine}${(opts.bodyTemplate as (d: string) => string)(doc)}`)
      applyBoth(view, completion, from, to)
      return
    }
    view.dispatch({
      changes: { from: headerPos, insert: opts.headerLine },
      userEvent: 'input.complete'
    })
    const shift = opts.headerLine.length
    applyBody(view, completion, from + shift, to + shift)
  }
}

/** 把补全项 type 归到六类之一 */
export function badgeKindOf(type?: string): CompletionBadgeKind {
  if (
    type === 'keyword' ||
    type === 'snippet' ||
    type === 'method' ||
    type === 'function' ||
    type === 'class' ||
    type === 'variable'
  ) {
    return type
  }
  return 'variable'
}

/** 组装统一的本地补全扩展（Tab 确认补全） */
export function buildCompletionExtension(source: CompletionSource): Extension {
  return [
    autocompletion({
      override: [source],
      icons: false,
      interactionDelay: 0,
      activateOnTypingDelay: 40,
      // 类别不再单独标：字的颜色就是插入后在代码里的颜色（docs/47 §2）
      optionClass: (c) => {
        const kind = badgeKindOf(c.type)
        return `mi-opt-${kind === 'function' ? 'method' : kind}${c.detail && /^[ -~]+$/.test(c.detail) ? ' mi-opt-code' : ''}`
      },
      // 只有选中的那一行显示（样式里控制）
      addToOptions: [{
        position: 90,
        render() {
          const key = document.createElement('kbd')
          key.className = 'cm-mi-tab'
          key.textContent = 'Tab'
          return key
        }
      }]
    }),
    // 补全弹层打开时 Tab 直接接受补全；弹层关闭时返回 false，交给 snippet 跳位或缩进
    Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }]))
  ]
}
