/**
 * 编辑器查找替换（J5）与整理缩排（J6）扩展。
 *
 * 对全部语言生效（挂在 baseEditorExtensions 里）：
 * - J5：Ctrl+F 查找、Ctrl+H 替换、F3/Shift+F3 下一个/上一个、Ctrl+D 选中下一个相同词、Ctrl+G 跳转行；
 *       顶部面板 + 全中文短语（文案统一来自 copy.ts 的 EDITOR_IDE.SEARCH）。
 * - J6：Shift+Alt+F 整理缩排；有选区时整理选区，无选区时整理全文，单次 transaction 可一步 Ctrl+Z 撤销。
 */
import { ensureSyntaxTree, indentRange, language, syntaxTree } from '@codemirror/language'
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  gotoLine,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  selectNextOccurrence,
  selectSelectionMatches
} from '@codemirror/search'
import { EditorState } from '@codemirror/state'
import type { ChangeSet, ChangeSpec, Extension, StateCommand } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import type { EditorView, KeyBinding } from '@codemirror/view'
import { EDITOR_IDE } from './copy'

const S = EDITOR_IDE.SEARCH

/** `@codemirror/search` 面板与跳转行弹窗的全部中文短语映射 */
export const EDITOR_SEARCH_PHRASES: Readonly<Record<string, string>> = {
  Find: S.FIND,
  Replace: S.REPLACE,
  next: S.NEXT,
  previous: S.PREVIOUS,
  all: S.ALL,
  'match case': S.MATCH_CASE,
  'by word': S.BY_WORD,
  regexp: S.REGEXP,
  replace: S.REPLACE_BTN,
  'replace all': S.REPLACE_ALL,
  close: S.CLOSE,
  'Go to line': S.GOTO_LINE,
  go: S.GO,
  'current match': S.CURRENT_MATCH,
  'on line': S.ON_LINE,
  'replaced match on line $': S.REPLACED_ONE,
  'replaced $ matches': S.REPLACED_ALL
}

/** 打开顶部查找/替换面板并把焦点放到替换输入框（Ctrl+H） */
export function openReplacePanel(view: EditorView): boolean {
  openSearchPanel(view)
  const focusReplace = (): void => {
    const input = view.dom.querySelector<HTMLInputElement>('.cm-search input[name="replace"]')
    if (input) {
      input.focus()
      input.select()
    }
  }
  focusReplace()
  // 面板若在异步刷新后才挂载，补一次微任务聚焦
  if (typeof queueMicrotask === 'function') queueMicrotask(focusReplace)
  return true
}

/** 查找、替换、多光标选中下一处与跳转行快捷键 */
export const editorSearchKeymap: readonly KeyBinding[] = [
  { key: 'Mod-f', run: openSearchPanel, scope: 'editor search-panel', preventDefault: true },
  { key: 'Mod-h', run: openReplacePanel, scope: 'editor search-panel', preventDefault: true },
  { key: 'F3', run: findNext, shift: findPrevious, scope: 'editor search-panel', preventDefault: true },
  { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
  { key: 'Mod-g', run: gotoLine, scope: 'editor search-panel', preventDefault: true },
  { key: 'Escape', run: closeSearchPanel, scope: 'editor search-panel' },
  { key: 'Mod-Shift-l', run: selectSelectionMatches }
]

/** 查找替换组合扩展（顶部面板 + 选区同词高亮 + 中文短语 + 快捷键） */
export function editorSearchExtension(): Extension {
  return [
    search({ top: true }),
    highlightSelectionMatches(),
    EditorState.phrases.of(EDITOR_SEARCH_PHRASES),
    keymap.of(editorSearchKeymap)
  ]
}

interface TripleStringRange {
  from: number
  to: number
}

const TRIPLE_QUOTE_HEAD_RE = /^[rRbBuUfF]{0,2}("""|''')/

/** 收集 Python 语法树中所有三引号字符串的字符区间（未闭合时延伸到文档末尾） */
function collectPythonTripleStrings(state: EditorState): TripleStringRange[] {
  const ranges: TripleStringRange[] = []
  const doc = state.doc
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== 'String' && node.name !== 'FormatString') return
      const head = doc.sliceString(node.from, Math.min(node.to, node.from + 6))
      const m = TRIPLE_QUOTE_HEAD_RE.exec(head)
      if (!m) return
      const quote = m[1]
      const minClosedLen = m[0].length + 3
      const isClosed =
        node.to - node.from >= minClosedLen && doc.sliceString(node.to - 3, node.to) === quote
      ranges.push({ from: node.from, to: isClosed ? node.to : Number.POSITIVE_INFINITY })
      return false
    }
  })
  return ranges
}

function isInsideTripleString(pos: number, ranges: readonly TripleStringRange[]): boolean {
  return ranges.some((r) => r.from < pos && pos < r.to)
}

/** 按 Python 官方 8 列制表位规则计算前导空白的等效缩进列宽 */
export function pythonIndentColumn(leadingWs: string): number {
  let col = 0
  for (let i = 0; i < leadingWs.length; i++) {
    col = leadingWs[i] === '\t' ? col + (8 - (col % 8)) : col + 1
  }
  return col
}

/** 校验缩进列宽变换前后是否严格保持全部两两大小与相等关系（不吸进也不踢出任何块） */
export function preservesIndentHierarchy(before: readonly number[], after: readonly number[]): boolean {
  if (before.length !== after.length) return false
  const mapped = new Map<number, number>()
  for (let i = 0; i < before.length; i++) {
    const prev = mapped.get(before[i])
    if (prev !== undefined && prev !== after[i]) return false
    mapped.set(before[i], after[i])
  }
  const sortedKeys = [...mapped.keys()].sort((a, b) => a - b)
  for (let i = 1; i < sortedKeys.length; i++) {
    if (mapped.get(sortedKeys[i])! <= mapped.get(sortedKeys[i - 1])!) return false
  }
  return true
}

function expandTabs4(ws: string): string {
  return ws.replace(/\t/g, '    ')
}

function expandTabs8(ws: string): string {
  return ' '.repeat(pythonIndentColumn(ws))
}

/**
 * Python 保语义整理：
 * - 绝不套用语法树重新缩进，避免把 if/for/def 后的外层语句吸进或踢出代码块；
 * - 清理行尾空白，并把行首 Tab 转为 4 空格（若混用空格与 Tab 导致 4 空格破坏层级关系，
 *   自动退回到 Python 等效 8 列制表位空格，确保层级关系零变化）；
 * - 三引号字符串（"""...""" / '''...'''）内部的行首与行尾空白一律不动。
 */
function formatPythonIndentationChanges(state: EditorState): ChangeSet {
  const doc = state.doc
  const tripleRanges = collectPythonTripleStrings(state)
  const nonEmpty = state.selection.ranges.filter((r) => !r.empty)

  const targetLines = new Set<number>()
  if (nonEmpty.length === 0) {
    for (let ln = 1; ln <= doc.lines; ln++) targetLines.add(ln)
  } else {
    for (const r of nonEmpty) {
      const startLn = doc.lineAt(r.from).number
      const endPos = r.to > r.from && doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to
      const endLn = doc.lineAt(endPos).number
      for (let ln = startLn; ln <= endLn; ln++) targetLines.add(ln)
    }
  }

  // 用整篇文档的非空非注释代码行校验 Tab → 4 空格是否保持缩进层级不变
  const beforeCols: number[] = []
  const afterCols4: number[] = []
  for (let ln = 1; ln <= doc.lines; ln++) {
    const line = doc.line(ln)
    if (isInsideTripleString(line.from, tripleRanges)) continue
    const text = line.text
    if (/^[ \t]*$/.test(text) || /^[ \t]*#/.test(text)) continue
    const leading = /^[ \t]*/.exec(text)![0]
    beforeCols.push(pythonIndentColumn(leading))
    afterCols4.push(targetLines.has(ln) ? expandTabs4(leading).length : pythonIndentColumn(leading))
  }

  const expandTabs = preservesIndentHierarchy(beforeCols, afterCols4) ? expandTabs4 : expandTabs8
  const specs: ChangeSpec[] = []

  for (let ln = 1; ln <= doc.lines; ln++) {
    if (!targetLines.has(ln)) continue
    const line = doc.line(ln)
    const text = line.text
    if (text.length === 0) continue

    const leadingProtected = isInsideTripleString(line.from, tripleRanges)
    const trailingProtected = isInsideTripleString(line.to, tripleRanges)

    // 纯空白行：不在三引号字符串内时直接清空
    if (/^[ \t]+$/.test(text)) {
      if (!leadingProtected && !trailingProtected) {
        specs.push({ from: line.from, to: line.to, insert: '' })
      }
      continue
    }

    const leading = /^[ \t]*/.exec(text)![0]
    if (!leadingProtected && leading.includes('\t')) {
      specs.push({ from: line.from, to: line.from + leading.length, insert: expandTabs(leading) })
    }

    const trailing = /[ \t]+$/.exec(text)?.[0] ?? ''
    if (!trailingProtected && trailing.length > 0) {
      specs.push({ from: line.to - trailing.length, to: line.to, insert: '' })
    }
  }

  return state.changes(specs)
}

/**
 * 计算整理缩排所需的变更集（纯状态计算，便于单测直接验证）：
 * - Python：执行保语义整理（清行尾空白、Tab 展开且不改变层级、跳过三引号字符串）；
 * - 其他语言（C / C++ / Java）：按语法树整理缩排（有选区只整理选区行，无选区整理全文）。
 */
export function formatIndentationChanges(state: EditorState): ChangeSet {
  ensureSyntaxTree(state, state.doc.length, 200)
  if (state.facet(language)?.name === 'python') {
    return formatPythonIndentationChanges(state)
  }
  const nonEmpty = state.selection.ranges.filter((r) => !r.empty)
  if (nonEmpty.length === 0) {
    return indentRange(state, 0, state.doc.length)
  }
  if (nonEmpty.length === 1) {
    return indentRange(state, nonEmpty[0].from, nonEmpty[0].to)
  }
  const seen = new Set<number>()
  const specs: ChangeSpec[] = []
  for (const r of nonEmpty) {
    const cs = indentRange(state, r.from, r.to)
    cs.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      if (seen.has(fromA)) return
      seen.add(fromA)
      specs.push({ from: fromA, to: toA, insert: inserted.toString() })
    })
  }
  return state.changes(specs)
}

/** Shift+Alt+F 命令：单次可撤销事务完成缩排整理 */
export const formatIndentation: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false
  const changes = formatIndentationChanges(state)
  if (!changes.empty) {
    dispatch(state.update({ changes, userEvent: 'input.format' }))
  }
  return true
}

/** 整理缩排快捷键 */
export const editorFormatKeymap: readonly KeyBinding[] = [
  { key: 'Shift-Alt-f', run: formatIndentation, preventDefault: true }
]
