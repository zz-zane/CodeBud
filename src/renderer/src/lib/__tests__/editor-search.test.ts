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
  formatIndentationChanges,
  preservesIndentHierarchy,
  pythonIndentColumn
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

  it('C / C++ 整理缩排正确处理预处理指令、结构体、类、分支与单步撤销', () => {
    const messyC = [
      '   #include <stdio.h>',
      'struct Point {',
      'int x;',
      'int y;',
      '};',
      'int main(void) {',
      'int a = 1;',
      'if (a > 0) {',
      'printf("%d\\n", a);',
      '} else {',
      'printf("0\\n");',
      '}',
      'return 0;',
      '}'
    ].join('\n')

    let cState = EditorState.create({
      doc: messyC,
      extensions: [history(), languageExtension('c')]
    })
    const cDispatch = (tr: { state: EditorState }): void => {
      cState = tr.state
    }
    expect(formatIndentation({ state: cState, dispatch: cDispatch })).toBe(true)
    const cLines = cState.doc.toString().split('\n')
    expect(cLines[0]).toBe('#include <stdio.h>')
    expect(cLines[2]).toBe('  int x;')
    expect(cLines[6]).toBe('  int a = 1;')
    expect(cLines[8]).toBe('    printf("%d\\n", a);')
    expect(cLines[9]).toBe('  } else {')
    expect(cLines[13]).toBe('}')
    expect(undo({ state: cState, dispatch: cDispatch })).toBe(true)
    expect(cState.doc.toString()).toBe(messyC)

    const messyCpp = [
      '#include <iostream>',
      'class Box {',
      'public:',
      'int v;',
      'void show() {',
      'std::cout << v << std::endl;',
      '}',
      '};'
    ].join('\n')
    const cppState = EditorState.create({
      doc: messyCpp,
      extensions: [languageExtension('cpp')]
    })
    const cppOut = cppState.update({ changes: formatIndentationChanges(cppState) }).state.doc.toString()
    expect(cppOut).toContain('  int v;')
    expect(cppOut).toContain('    std::cout << v << std::endl;')
    expect(cppOut).toContain('  }')
  })

  it('Python 整理不改变代码块缩进层级（if 后外层语句不被吸进或踢出）', () => {
    const pyCode = [
      'def check(x):   ',
      '  if x > 0:  ',
      '    print("pos")   ',
      '  print("after if")  ',
      'print("top")   '
    ].join('\n')

    const codeIndentCols = (doc: string): number[] =>
      doc
        .split('\n')
        .filter((l) => l.trim().length > 0 && !l.trimStart().startsWith('#'))
        .map((l) => pythonIndentColumn(/^[ \t]*/.exec(l)![0]))

    const state = EditorState.create({
      doc: pyCode,
      extensions: [languageExtension('python')]
    })
    const formatted = state.update({ changes: formatIndentationChanges(state) }).state.doc.toString()

    // 仅清理行尾空白，原有 2 空格层级完全保留
    expect(formatted).toBe(
      [
        'def check(x):',
        '  if x > 0:',
        '    print("pos")',
        '  print("after if")',
        'print("top")'
      ].join('\n')
    )
    expect(preservesIndentHierarchy(codeIndentCols(pyCode), codeIndentCols(formatted))).toBe(true)
  })

  it('Python 纯 Tab 缩进转为 4 空格，保持严格层级不变且支持一步 Ctrl+Z 撤销', () => {
    const tabPy = [
      'def walk(items):  ',
      '\tfor x in items:\t',
      '\t\tif x > 0: ',
      '\t\t\tprint(x)   ',
      '\t\tprint("end if")',
      '\tprint("end for")',
      '   ',
      'walk([1, 2])  '
    ].join('\n')

    const codeCols = (doc: string): number[] =>
      doc
        .split('\n')
        .filter((l) => l.trim().length > 0)
        .map((l) => pythonIndentColumn(/^[ \t]*/.exec(l)![0]))

    let state = EditorState.create({
      doc: tabPy,
      extensions: [history(), languageExtension('python')]
    })
    const dispatch = (tr: { state: EditorState }): void => {
      state = tr.state
    }
    expect(formatIndentation({ state, dispatch })).toBe(true)
    const out = state.doc.toString()

    expect(out).toBe(
      [
        'def walk(items):',
        '    for x in items:',
        '        if x > 0:',
        '            print(x)',
        '        print("end if")',
        '    print("end for")',
        '',
        'walk([1, 2])'
      ].join('\n')
    )
    expect(out).not.toContain('\t')
    expect(preservesIndentHierarchy(codeCols(tabPy), codeCols(out))).toBe(true)

    expect(undo({ state, dispatch })).toBe(true)
    expect(state.doc.toString()).toBe(tabPy)
  })

  it('Python 混用空格与 Tab 或局部选区整理时，绝不把内层语句踢出或合并到外层', () => {
    // 4 空格外层 + 1 个 Tab 内层（Python 制表位下为 4 < 8；若机械转 4 空格会坍缩成 4 == 4）
    const mixed = ['if a:', '    if b:', '\tprint("inside b")', '    print("after b")'].join('\n')
    const colsOf = (doc: string): number[] =>
      doc.split('\n').map((l) => pythonIndentColumn(/^[ \t]*/.exec(l)![0]))

    const s1 = EditorState.create({ doc: mixed, extensions: [languageExtension('python')] })
    const out1 = s1.update({ changes: formatIndentationChanges(s1) }).state.doc.toString()
    expect(out1).not.toContain('\t')
    expect(preservesIndentHierarchy(colsOf(mixed), colsOf(out1))).toBe(true)
    const lines1 = out1.split('\n')
    expect(lines1[2].search(/\S/)).toBeGreaterThan(lines1[1].search(/\S/))
    expect(lines1[3].search(/\S/)).toBe(lines1[1].search(/\S/))

    // 仅选中 Tab 缩进的最内层一行：未选中的外层仍保留 Tab（列宽 8），选区不能缩到 <= 8
    const partialTab = ['def f():', '\tif x:', '\t\tprint(1)   ', '\tprint(2)'].join('\n')
    const line3From = partialTab.indexOf('\t\tprint(1)')
    const line3To = partialTab.indexOf('\n\tprint(2)')
    const s2 = EditorState.create({
      doc: partialTab,
      selection: EditorSelection.single(line3From, line3To),
      extensions: [languageExtension('python')]
    })
    const out2 = s2.update({ changes: formatIndentationChanges(s2) }).state.doc.toString()
    expect(preservesIndentHierarchy(colsOf(partialTab), colsOf(out2))).toBe(true)
    expect(out2.split('\n')[2]).toBe('                print(1)')
  })

  it('Python 三引号字符串（""" / \'\'\' / r""" / f""" / 未闭合）内部空白完全不动', () => {
    const pyTriple = [
      'def demo():   ',
      '\ts1 = """keep trail   ',
      '\tkeep leading tab   ',
      '    ',
      '\t"""   ',
      "\ts2 = '''\tinner   ",
      "\t\tline2  ",
      "\t'''  ",
      '\ts3 = f"""  {1}   ',
      '\tkeep f-str   ',
      '\t"""  ',
      '\t# comment   '
    ].join('\n')

    const state = EditorState.create({
      doc: pyTriple,
      extensions: [languageExtension('python')]
    })
    const out = state.update({ changes: formatIndentationChanges(state) }).state.doc.toString()

    expect(out).toBe(
      [
        'def demo():',
        '    s1 = """keep trail   ',
        '\tkeep leading tab   ',
        '    ',
        '\t"""',
        "    s2 = '''\tinner   ",
        "\t\tline2  ",
        "\t'''",
        '    s3 = f"""  {1}   ',
        '\tkeep f-str   ',
        '\t"""',
        '    # comment'
      ].join('\n')
    )

    // 未闭合三引号字符串尾部同样受保护
    const unclosed = '\ts = r"""open   \n\tkeep_me   '
    const sUnclosed = EditorState.create({ doc: unclosed, extensions: [languageExtension('python')] })
    const outUnclosed = sUnclosed.update({ changes: formatIndentationChanges(sUnclosed) }).state.doc.toString()
    expect(outUnclosed).toBe('    s = r"""open   \n\tkeep_me   ')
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
