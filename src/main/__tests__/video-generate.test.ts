import { expect, it } from 'vitest'
import { matchesTraceOutput } from '../video/generate'

it('输出比对忽略换行差异，内容不同照样判错', () => {
  expect(matchesTraceOutput('a\nb\nc', 'a\r\nb\rc\r\n')).toBe(true)
  expect(matchesTraceOutput('a\nb', 'a\r\nc\r\n')).toBe(false)
})
