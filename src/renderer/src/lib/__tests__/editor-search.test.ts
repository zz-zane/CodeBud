import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { history, undo } from '@codemirror/commands'
import { selectNextOccurrence } from '@codemirror/search'
import {
  EDITOR_SEARCH_PHRASES,
  editorFormatKeymap,
  editorSearchExtension,
  editorSearchKeymap,
  formatIndentation,
  formatIndentationChanges
} from '../editor-search'
import { baseEditorExtensions, languageExtension } from '../editor-setup'

describe('J5 查找 / 替换 / 跳转行', () => {
  it('覆盖 @codemirror/search 全部界面短语且为简体中文', () => {
    const requiredKeys = [
      'Find',
      'Replace',
      'next',
      'previous',
      'all',
      'match case',
      'by word',
      'regexp',
      'replace',
      'replace all',
      'close',
      'Go to line',
      'go'
    ]
    for (const key of requiredKeys) {
      expect(EDITOR_SEARCH_PHRASES[key], `缺少短语 ${key}`).toMatch(/[\u4e00-\u9fff]/)
    }

    const state = EditorState.create({ doc: '', extensions: [editorSearchExtension()] })
    expect(state.phrase('Find')).toBe('查找')
    expect(state.phrase('Replace')).toBe('替换')
    expect(state.phrase('Go to line')).toBe('跳转到行')
    expect(state.phrase('replace all')).toBe('全部替换')
  })

  it('快捷键绑定完整覆盖 Ctrl+F / Ctrl+H / F3 / Shift+F3 / Ctrl+D / Ctrl+G / Shift+Alt+F', () => {
    const keys = editorSearchKeymap.map((b) => b.key)
    expect(keys).toEqual(expect.arrayContaining(['Mod-f', 'Mod-h', 'F3', 'Mod-d', 'Mod-g', 'Escape']))
    const f3 = editorSearchKeymap.find((b) => b.key === 'F3')
    expect(f3?.shift).toBeTypeOf('function')

    expect(editorFormatKeymap.map((b) => b.key)).toContain('Shift-Alt-f')
  })

  it('Ctrl+D (selectNextOccurrence) 能连续选中多个相同标识符', () => {
    const doc = 'int count = 1;\ncount = count + 2;'
    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(5), // 落在第一个 count 中间
      extensions: [...baseEditorExtensions(() => {}), languageExtension('java')]
    })
    const run = (): boolean =>
      selectNextOccurrence({
        state,
        dispatch: (tr) => {
          state = tr.state
        }
      })

    expect(run()).toBe(true)
    expect(state.selection.ranges.length).toBe(1)
    expect(state.sliceDoc(state.selection.main.from, state.selection.main.to)).toBe('count')

    expect(run()).toBe(true)
    expect(state.selection.ranges.length).toBe(2)

    expect(run()).toBe(true)
    expect(state.selection.ranges.length).toBe(3)
  })
})

describe('J6 整理缩排 (Shift+Alt+F)', () => {
  const messyJava = [
    'public class Main {',
    'public static void main(String[] args) {',
    'int x = 1;',
    'if (x > 0) {',
    'System.out.println(x);',
    '}',
    '}',
    '}'
  ].join('\n')

  it('无选区时整理整篇文档缩排，且一次 Ctrl+Z 即可完全撤销', () => {
    let state = EditorState.create({
      doc: messyJava,
      selection: EditorSelection.cursor(0),
      extensions: [history(), languageExtension('java')]
    })
    const dispatch = (tr: { state: EditorState }): void => {
      state = tr.state
    }

    const handled = formatIndentation({ state, dispatch })
    expect(handled).toBe(true)

    const formatted = state.doc.toString()
    expect(formatted).not.toBe(messyJava)
    const lines = formatted.split('\n')
    expect(lines[0]).toBe('public class Main {')
    expect(lines[1]).toMatch(/^\s+public static void main/)
    expect(lines[2].search(/\S/)).toBeGreaterThan(lines[1].search(/\S/))
    expect(lines[4].search(/\S/)).toBeGreaterThan(lines[3].search(/\S/))
    expect(lines[7]).toBe('}')

    // 一步撤销还原全文
    expect(undo({ state, dispatch })).toBe(true)
    expect(state.doc.toString()).toBe(messyJava)
  })

  it('有选区时只整理选区覆盖的行，不改动选区外内容', () => {
    const doc = [
      'public class Main {',
      '  public static void main(String[] args) {',
      'int a = 1;',
      'int b = 2;',
      '  }',
      '}'
    ].join('\n')
    const line3From = doc.indexOf('int a = 1;')
    const line3To = line3From + 'int a = 1;'.length

    const state = EditorState.create({
      doc,
      selection: EditorSelection.single(line3From, line3To),
      extensions: [languageExtension('java')]
    })
    const changes = formatIndentationChanges(state)
    const next = state.update({ changes }).state.doc.toString().split('\n')
    expect(next[2]).toMatch(/^\s{4}int a = 1;/)
    // 未选中的第 4 行保持原状
    expect(next[3]).toBe('int b = 2;')
  })

  it('C++ 等非 Java 语言同样支持整理缩排', () => {
    const messyCpp = 'int main() {\nint a = 1;\nreturn 0;\n}'
    const state = EditorState.create({
      doc: messyCpp,
      extensions: [languageExtension('cpp')]
    })
    const next = state.update({ changes: formatIndentationChanges(state) }).state.doc.toString()
    expect(next).toContain('  int a = 1;')
    expect(next).toContain('  return 0;')
  })

  it('只读状态下拒绝改动', () => {
    let dispatched = false
    const state = EditorState.create({
      doc: messyJava,
      extensions: [EditorState.readOnly.of(true), languageExtension('java')]
    })
    const ok = formatIndentation({
      state,
      dispatch: () => {
        dispatched = true
      }
    })
    expect(ok).toBe(false)
    expect(dispatched).toBe(false)
  })
})
