import { describe, expect, it } from 'vitest'
import { autoInsertTarget, firstRunnableBlock } from '../insert-code'
import { codeLangOf } from '../md'

const EMPTY = { c: '', cpp: '', java: '', python: '' }
const ANSWER = '下面是例子：\n\n```text\n先看思路\n```\n\n```java\npublic class Main {\n    public static void main(String[] a) {}\n}\n```\n\n```python\nprint(1)\n```\n'

describe('AI 代码放入代码框（docs/43 J3）', () => {
  it('codeLangOf：认 AI 常用的别名，认不出返回 undefined', () => {
    expect(codeLangOf('java')).toBe('java')
    expect(codeLangOf('py')).toBe('python')
    expect(codeLangOf('C++')).toBe('cpp')
    expect(codeLangOf('text')).toBeUndefined()
  })

  it('firstRunnableBlock：跳过不能跑的代码块，取第一段能跑的', () => {
    expect(firstRunnableBlock(ANSWER)).toEqual({ lang: 'java', code: 'public class Main {\n    public static void main(String[] a) {}\n}' })
    expect(firstRunnableBlock('没有代码')).toBeNull()
  })

  it('autoInsertTarget：只在运行代码页、当前和目标语言的代码框都空时才自动放入', () => {
    expect(autoInsertTarget(ANSWER, true, '', EMPTY)?.lang).toBe('java')
    expect(autoInsertTarget(ANSWER, false, '', EMPTY)).toBeNull()
    expect(autoInsertTarget(ANSWER, true, 'int x;', EMPTY)).toBeNull()
    expect(autoInsertTarget(ANSWER, true, '', { ...EMPTY, java: 'class A {}' })).toBeNull()
  })
})
