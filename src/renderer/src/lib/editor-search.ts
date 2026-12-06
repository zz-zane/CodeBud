/**
 * 编辑器查找替换（J5）与整理缩排（J6）扩展。
 *
 * 对全部语言生效（挂在 baseEditorExtensions 里）：
 * - J5：Ctrl+F 查找、Ctrl+H 替换、F3/Shift+F3 下一个/上一个、Ctrl+D 选中下一个相同词、Ctrl+G 跳转行；
 *       顶部面板 + 全中文短语（文案统一来自 copy.ts 的 EDITOR_IDE.SEARCH）。
 * - J6：Shift+Alt+F 整理缩排；有选区时整理选区，无选区时整理全文，单次 transaction 可一步 Ctrl+Z 撤销。
 */
import { ensureSyntaxTree, indentRange } from '@codemirror/language'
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

/**
 * 计算整理缩排所需的变更集（纯状态计算，便于单测直接验证）：
 * - 有非空选区：仅整理选区覆盖的行；
 * - 无选区（仅光标）：整理整篇文档。
 */
export function formatIndentationChanges(state: EditorState): ChangeSet {
  ensureSyntaxTree(state, state.doc.length, 200)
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
