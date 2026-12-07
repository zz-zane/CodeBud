import { describe, expect, it } from 'vitest'
import { applyEdits, hunkLines, parseEditBody } from '../code-edits'

const CODE = 'public class Main {\n    static void bubbleSot(int[] arr) {\n        int n = arr.length;\n    }\n}\n'
const ANSWER = '改一下：\n```edit:Main.java\n<<<<<<< 原\n    static void bubbleSot(int[] arr) {\n=======\n    static void bubbleSort(int[] arr) {\n>>>>>>> 改\n```\n'
const edit = { hunks: parseEditBody(ANSWER) }

describe('AI 改代码（docs/44 §3）', () => {
  it('解析出改动', () => {
    expect(edit.hunks).toEqual([{ search: '    static void bubbleSot(int[] arr) {', replace: '    static void bubbleSort(int[] arr) {' }])
  })
  it('应用：逐字匹配；行尾空白不同也能对上；返回改动的第一行', () => {
    const r = applyEdits(CODE, edit.hunks)
    expect(r).toMatchObject({ ok: true, firstLine: 2 })
    if (r.ok) expect(r.code).toContain('bubbleSort(int[] arr)')
    const trailing = CODE.replace('arr) {\n        int', 'arr) {   \n        int')
    expect(applyEdits(trailing, edit.hunks).ok).toBe(true)
  })
  it('对不上 / 不唯一：整组不改', () => {
    expect(applyEdits(CODE, [{ search: 'nope', replace: 'x' }, { search: 'Main', replace: 'M' }])).toEqual({ ok: false, failedHunk: 0 })
    expect(applyEdits('a\na\n', [{ search: 'a', replace: 'b' }])).toEqual({ ok: false, failedHunk: 0 })
    expect(applyEdits('', [{ search: '', replace: 'class A {}' }])).toMatchObject({ ok: true, code: 'class A {}' })
  })
  it('卡片行：标原文行号', () => {
    expect(hunkLines(CODE, edit.hunks[0])).toEqual([
      { kind: 'del', no: 2, text: '    static void bubbleSot(int[] arr) {' },
      { kind: 'add', no: 2, text: '    static void bubbleSort(int[] arr) {' }
    ])
  })
})

describe('文件标签进提示词（docs/44 §3）', () => {
  it('带上整份文件原文和改动格式说明；没有文件标签时不带', async () => {
    const { buildStudentUserPrompt } = await import('../ai-assistant-prompt')
    const code = 'if (a < b) {}'
    const withFile = buildStudentUserPrompt('看看', [{ id: 'file-Main.java', type: 'file', title: 'Main.java', content: code }])
    expect(withFile).toContain(code)
    expect(withFile).toContain('```edit:Main.java')
    expect(buildStudentUserPrompt('看看', [])).not.toContain('edit:')
  })
})

describe('选中再问只带选区（docs/44 §3.1，Codex 第一轮）', () => {
  it('有选区时不带整份文件，带选区和行号；仍有改动格式说明', async () => {
    const { buildStudentUserPrompt } = await import('../ai-assistant-prompt')
    const p = buildStudentUserPrompt('看看', [
      { id: 'file-Main.java', type: 'file', title: 'Main.java', content: 'line1\nSELECTED\nUNSELECTED_FIXTURE_44' },
      { id: 'sel-editor', type: 'selection', title: '选中 第 2 行', content: 'Main.java 第 2 行：\nSELECTED' }
    ])
    expect(p).toContain('Main.java 第 2 行：\nSELECTED')
    expect(p).not.toContain('UNSELECTED_FIXTURE_44')
    expect(p).toContain('```edit:Main.java')
  })
})

describe('附上多个文件（＋ 文件）', () => {
  it('几个文件都给全文；选区只压缩它所在的那个文件；合计过长时截断并说明', async () => {
    const { buildStudentUserPrompt } = await import('../ai-assistant-prompt')
    const file = (title: string, content: string) => ({ id: `file-${title}`, type: 'file' as const, title, content })
    const sel = { id: 'sel-editor', type: 'selection' as const, title: '', content: 'main.c 第 1 行：\nPICKED' }
    const p = buildStudentUserPrompt('看', [file('main.c', 'WHOLE_MAIN'), file('util.h', 'UTIL_BODY'), sel])
    expect(p).toContain('UTIL_BODY')
    expect(p).not.toContain('WHOLE_MAIN')
    const long = buildStudentUserPrompt('看', ['a.c', 'b.c', 'c.c'].map((n) => file(n, 'x'.repeat(29000))))
    expect(long.match(/x/g)!.length).toBeLessThan(60100)
    expect(long).toContain('c.c（过长，只给出开头）')
  })
})
