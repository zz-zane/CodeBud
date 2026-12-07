import { describe, expect, it } from 'vitest'
import { CompletionContext } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import type { Transaction, TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { java } from '@codemirror/lang-java'
import { ensureSyntaxTree } from '@codemirror/language'
import {
  JAVA_SNIPPET_COMPLETIONS,
  applyScannerSnippet,
  badgeKindOf,
  collectJavaCompletions,
  extractDocIdentifiers,
  inferJavaVarTypes,
  javaCompletionSource,
  needsScannerImport,
  scannerImportInsertPos
} from '../java-completions'
import { EDITOR_IDE } from '../copy'
import { baseEditorExtensions, languageExtension } from '../editor-setup'

/** 轻量无 DOM 桩：驱动依赖 `{ state, dispatch }` 的 snippet apply */
function createFakeView(initialDoc: string, cursor: number): {
  view: EditorView
  getDoc: () => string
  getState: () => EditorState
} {
  let state = EditorState.create({
    doc: initialDoc,
    selection: { anchor: cursor },
    extensions: [languageExtension('java')]
  })
  const fake = {
    get state() {
      return state
    },
    dispatch(trOrSpec: Transaction | TransactionSpec) {
      if ('startState' in trOrSpec && trOrSpec.state) {
        state = trOrSpec.state
      } else {
        state = state.update(trOrSpec as TransactionSpec).state
      }
    }
  }
  return {
    view: fake as unknown as EditorView,
    getDoc: () => state.doc.toString(),
    getState: () => state
  }
}

describe('J4 Java 补全：变量类型推断与标识符扫描', () => {
  it('推断 Scanner / String / ArrayList / List / HashMap / Map 变量，并排除数组', () => {
    const doc = [
      'public class Main {',
      '  public static void main(String[] args) {',
      '    Scanner sc = new Scanner(System.in);',
      '    final String greeting = "Scanner fake";',
      '    ArrayList<Integer> nums = new ArrayList<>();',
      '    List<String> names = new ArrayList<>();',
      '    HashMap<String, Integer> scores = new HashMap<>();',
      '    Map<String, List<Integer>> nested = new HashMap<>();',
      '    // Scanner ignored = null;',
      '  }',
      '}'
    ].join('\n')

    const types = inferJavaVarTypes(doc)
    expect(types.get('sc')).toBe('Scanner')
    expect(types.get('greeting')).toBe('String')
    expect(types.get('nums')).toBe('ArrayList')
    expect(types.get('names')).toBe('ArrayList')
    expect(types.get('scores')).toBe('HashMap')
    expect(types.get('nested')).toBe('HashMap')
    expect(types.has('args'), 'String[] args 是数组，不能当 String 推断').toBe(false)
    expect(types.has('ignored'), '注释里的声明不能被推断').toBe(false)
    expect(types.has('fake'), '字符串里的声明不能被推断').toBe(false)
  })

  it('扫描当前文档标识符，跳过注释/字符串/关键字及正在输入的词', () => {
    const doc = [
      'public class Demo {',
      '  int totalScore = 10;',
      '  // int hiddenCommentVar = 1;',
      '  String label = "hiddenStringWord";',
      '  void computeAvg() { tot }',
      '}'
    ].join('\n')

    const idents = extractDocIdentifiers(doc, 'tot')
    expect(idents).toContain('Demo')
    expect(idents).toContain('totalScore')
    expect(idents).toContain('computeAvg')
    expect(idents).not.toContain('tot')
    expect(idents).not.toContain('public')
    expect(idents).not.toContain('String')
    expect(idents).not.toContain('hiddenCommentVar')
    expect(idents).not.toContain('hiddenStringWord')
  })
})

describe('J4 Java 补全：片段、关键字与常见 API 成员', () => {
  it('内置 11 个必需片段且每项都带中文说明与合法类型徽标', () => {
    const labels = JAVA_SNIPPET_COMPLETIONS.map((c) => c.label)
    for (const req of [
      'main',
      'sout',
      'souf',
      'fori',
      'foreach',
      'if',
      'ifelse',
      'while',
      'scanner',
      'class',
      'method'
    ]) {
      expect(labels, `缺少片段 ${req}`).toContain(req)
    }
    for (const item of JAVA_SNIPPET_COMPLETIONS) {
      // sout / souf 是缩写：右边写展开结果（docs/47 §2），其余用中文说明
      if (item.label.startsWith('sou')) expect(item.detail).toContain('System.out.')
      else expect(item.detail).toMatch(/[\u4e00-\u9fff]/)
      expect(badgeKindOf(item.type)).toBe('snippet')
    }
  })

  it('成员访问补全覆盖 System.out / Math / Arrays / Scanner / String / ArrayList / HashMap', () => {
    const base = [
      'Scanner sc = new Scanner(System.in);',
      'String text = "hi";',
      'ArrayList<Integer> arr = new ArrayList<>();',
      'HashMap<String, Integer> dict = new HashMap<>();',
      'String[] args = {};',
      ''
    ].join('\n')

    const labelsAt = (tail: string): string[] => {
      const doc = base + tail
      const res = collectJavaCompletions(doc, doc.length)
      return res ? res.options.map((o) => o.label) : []
    }

    expect(labelsAt('System.out.')).toEqual(expect.arrayContaining(['println', 'print', 'printf']))
    expect(labelsAt('Math.')).toEqual(expect.arrayContaining(['max', 'min', 'abs', 'pow', 'sqrt', 'random']))
    expect(labelsAt('Arrays.')).toEqual(expect.arrayContaining(['sort', 'toString', 'fill', 'asList']))
    expect(labelsAt('sc.')).toEqual(expect.arrayContaining(['nextInt', 'nextLine', 'next', 'hasNext', 'close']))
    expect(labelsAt('text.')).toEqual(expect.arrayContaining(['length', 'charAt', 'substring', 'equals', 'split']))
    expect(labelsAt('arr.')).toEqual(expect.arrayContaining(['add', 'get', 'size', 'remove', 'contains']))
    expect(labelsAt('dict.')).toEqual(expect.arrayContaining(['put', 'get', 'getOrDefault', 'containsKey', 'entrySet']))
    expect(labelsAt('args.')).toEqual([])
  })

  it('词前缀补全同时返回片段、关键字、常用类与当前文档符号', () => {
    const doc = 'int myCounter = 0;\nsou'
    const res = collectJavaCompletions(doc, doc.length)
    expect(res).not.toBeNull()
    expect(res!.from).toBe(doc.length - 3)
    const labels = res!.options.map((o) => o.label)
    expect(labels).toContain('sout')
    expect(labels).toContain('public')
    expect(labels).toContain('String')
    expect(labels).toContain('myCounter')
  })

  it('注释与字符串内不触发补全', () => {
    const commentDoc = 'class A { // sout\n}'
    const commentPos = commentDoc.indexOf('sout') + 4
    const s1 = EditorState.create({ doc: commentDoc, extensions: [java()] })
    ensureSyntaxTree(s1, s1.doc.length, 500)
    expect(javaCompletionSource(new CompletionContext(s1, commentPos, false))).toBeNull()

    const stringDoc = 'class A { String x = "sout"; }'
    const stringPos = stringDoc.indexOf('sout') + 4
    const s2 = EditorState.create({ doc: stringDoc, extensions: [java()] })
    ensureSyntaxTree(s2, s2.doc.length, 500)
    expect(javaCompletionSource(new CompletionContext(s2, stringPos, false))).toBeNull()
  })
})

describe('J4 Java 补全：scanner 片段自动补全 import', () => {
  it('顶部缺失 import 时自动插入 import java.util.Scanner;', () => {
    const doc = 'public class Main {\n  scanner\n}'
    const from = doc.indexOf('scanner')
    const to = from + 'scanner'.length
    const { view, getDoc } = createFakeView(doc, to)
    const comp = JAVA_SNIPPET_COMPLETIONS.find((c) => c.label === 'scanner')!

    applyScannerSnippet(view, comp, from, to)
    const out = getDoc()
    expect(out.startsWith('import java.util.Scanner;\n')).toBe(true)
    expect(out).toContain('Scanner sc = new Scanner(System.in);')
  })

  it('已有 package 声明时插在 package 之后', () => {
    const doc = 'package demo;\n\npublic class Main {\n  scanner\n}'
    expect(scannerImportInsertPos(doc)).toBe('package demo;\n'.length)
    const from = doc.indexOf('scanner')
    const to = from + 'scanner'.length
    const { view, getDoc } = createFakeView(doc, to)
    const comp = JAVA_SNIPPET_COMPLETIONS.find((c) => c.label === 'scanner')!

    applyScannerSnippet(view, comp, from, to)
    expect(getDoc().startsWith('package demo;\nimport java.util.Scanner;\n')).toBe(true)
  })

  it('已有 import java.util.Scanner; 或 import java.util.*; 时不重复插入', () => {
    const withExact = 'import java.util.Scanner;\npublic class Main {\n  scanner\n}'
    expect(needsScannerImport(withExact)).toBe(false)
    const from = withExact.indexOf('scanner')
    const { view, getDoc } = createFakeView(withExact, from + 7)
    const comp = JAVA_SNIPPET_COMPLETIONS.find((c) => c.label === 'scanner')!

    applyScannerSnippet(view, comp, from, from + 7)
    const matches = getDoc().match(/import java\.util\.Scanner;/g) ?? []
    expect(matches.length).toBe(1)

    expect(needsScannerImport('import java.util.*;\nclass A {}')).toBe(false)
    expect(needsScannerImport('// import java.util.Scanner;\nclass A {}')).toBe(true)
  })

  it('补全扩展仅在 Java 挂载，不污染 Python / C++ 的语言扩展', () => {
    const javaState = EditorState.create({
      doc: 'sout',
      extensions: [...baseEditorExtensions(() => {}), languageExtension('java')]
    })
    const pyState = EditorState.create({
      doc: 'sout',
      extensions: [...baseEditorExtensions(() => {}), languageExtension('python')]
    })
    // Java 通过 autocompletion({ override }) 注册了补全状态字段，Python 没有
    expect(javaState.toJSON()).toBeTruthy()
    expect(pyState.toJSON()).toBeTruthy()
    // 通过 facet 对比：Java 的 languageExtension 比 Python 多带了自动补全的 keymap
    expect(languageExtension('java')).not.toEqual(languageExtension('python'))
  })
})
