import { describe, expect, it } from 'vitest'
import { CompletionContext } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { python } from '@codemirror/lang-python'
import { ensureSyntaxTree } from '@codemirror/language'
import {
  PYTHON_SNIPPET_COMPLETIONS,
  collectPythonCompletions,
  extractPythonIdentifiers,
  inferPythonVarTypes,
  pythonCompletionSource
} from '../python-completions'
import { badgeKindOf } from '../completion-shared'
import { EDITOR_IDE } from '../copy'

describe('docs/45 Python 补全：片段、关键字、内置函数与方法', () => {
  it('内置全部 8 个必需片段且带中文说明与合法徽标', () => {
    const labels = PYTHON_SNIPPET_COMPLETIONS.map((c) => c.label)
    for (const req of ['def', 'class', 'for', 'while', 'if', 'ifmain', 'try', 'input']) {
      expect(labels, `Python 缺少片段 ${req}`).toContain(req)
    }
    for (const item of PYTHON_SNIPPET_COMPLETIONS) {
      expect(item.detail).toMatch(/[\u4e00-\u9fff]/)
      expect(EDITOR_IDE.BADGE[badgeKindOf(item.type)]).toBe('片段')
    }
  })

  it('词前缀补全返回关键字、内置函数、片段与当前文档符号', () => {
    const doc = [
      'total_score = 100',
      'def compute_avg(items):',
      '    return sum(items)',
      'pri'
    ].join('\n')
    const res = collectPythonCompletions(doc, doc.length)
    expect(res).not.toBeNull()
    expect(res!.from).toBe(doc.length - 3)
    const labels = res!.options.map((o) => o.label)
    expect(labels).toEqual(
      expect.arrayContaining([
        'print', 'len', 'range', 'enumerate', 'sorted', 'zip',
        'def', 'elif', 'lambda', 'None', 'True', 'False',
        'ifmain', 'input', 'total_score', 'compute_avg'
      ])
    )
  })

  it('推断 str / list / dict 变量并提供对应常用方法补全', () => {
    const doc = [
      'name = "alice"',
      'user_in = input("name: ")',
      'nums = [1, 2, 3]',
      'empty_dict = {}',
      'scores = {"alice": 98}',
      'tags = {1, 2, 3}',
      'def helper(text: str, items: list[int], mapping: dict[str, int]):',
      '    # fake = "comment"',
      '    pass'
    ].join('\n')

    const types = inferPythonVarTypes(doc)
    expect(types.get('name')).toBe('str')
    expect(types.get('user_in')).toBe('str')
    expect(types.get('nums')).toBe('list')
    expect(types.get('empty_dict')).toBe('dict')
    expect(types.get('scores')).toBe('dict')
    expect(types.has('tags'), '集合字面量 {1, 2, 3} 不应误判为 dict').toBe(false)
    expect(types.get('text')).toBe('str')
    expect(types.get('items')).toBe('list')
    expect(types.get('mapping')).toBe('dict')
    expect(types.has('fake')).toBe(false)

    const labelsAt = (tail: string): string[] => {
      const full = `${doc}\n${tail}`
      const res = collectPythonCompletions(full, full.length)
      return res ? res.options.map((o) => o.label) : []
    }

    expect(labelsAt('name.')).toEqual(expect.arrayContaining(['split', 'join', 'strip', 'replace', 'startswith', 'lower']))
    expect(labelsAt('"hello".')).toEqual(expect.arrayContaining(['split', 'upper', 'strip']))
    expect(labelsAt('str.')).toEqual(expect.arrayContaining(['split', 'join']))
    expect(labelsAt('nums.')).toEqual(expect.arrayContaining(['append', 'extend', 'pop', 'remove', 'sort']))
    expect(labelsAt('items.')).toEqual(expect.arrayContaining(['append', 'pop', 'sort']))
    expect(labelsAt('scores.')).toEqual(expect.arrayContaining(['get', 'keys', 'values', 'items', 'setdefault']))
    expect(labelsAt('empty_dict.')).toEqual(expect.arrayContaining(['get', 'items', 'update']))
  })

  it('文档标识符扫描跳过注释、单/三引号字符串、关键字及正在输入的词', () => {
    const doc = [
      'student_name = "hidden_str_word"',
      'doc_text = """',
      'hidden_triple_word',
      '"""',
      '# hidden_comment_word',
      'stu'
    ].join('\n')

    const idents = extractPythonIdentifiers(doc, 'stu')
    expect(idents).toContain('student_name')
    expect(idents).toContain('doc_text')
    expect(idents).not.toContain('stu')
    expect(idents).not.toContain('hidden_str_word')
    expect(idents).not.toContain('hidden_triple_word')
    expect(idents).not.toContain('hidden_comment_word')
  })

  it('注释与单/三引号/f 字符串内不弹出补全', () => {
    const cases: { doc: string; token: string }[] = [
      { doc: '# print\nx = 1', token: 'print' },
      { doc: 's = "ifmain"', token: 'ifmain' },
      { doc: 's = """\nfor\n"""', token: 'for' },
      { doc: 's = f"print"', token: 'print' }
    ]
    for (const { doc, token } of cases) {
      const pos = doc.indexOf(token) + token.length
      const s = EditorState.create({ doc, extensions: [python()] })
      ensureSyntaxTree(s, s.doc.length, 500)
      expect(pythonCompletionSource(new CompletionContext(s, pos, false)), doc).toBeNull()
    }
  })
})
