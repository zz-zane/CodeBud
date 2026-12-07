import { describe, expect, it } from 'vitest'
import { queryTerms, searchPassages, splitPassages } from '../material-search'

describe('教材检索（docs/44 §1.3）', () => {
  it('检索词：中文两字词 + 英文单词', () => {
    expect(queryTerms('数组 ArrayList 怎么用')).toEqual(['arraylist', '数组', '怎么', '么用'])
  })
  it('requires distinct terms for automatic retrieval', () => {
    const book = { id: 'x', name: 'x', text: '数组数组数组' }
    expect(searchPassages([book], '数组 变量', 4)).toEqual([])
    expect(searchPassages([book], '数组', 4, 1)).toHaveLength(1)
  })
  it('切段：按空行合并到约 800 字，超长硬切', () => {
    expect(splitPassages('a\n\nb')).toEqual(['a\n\nb'])
    expect(splitPassages('x'.repeat(1700)).map((p) => p.length)).toEqual([800, 800, 100])
  })
  it('挑最相关的段落，带教材名和段号；无关问题不塞', () => {
    const book = { id: 'm1', name: 'Java 程序设计.pdf', text: ['第一章 变量与类型。int 和 double 的区别。', '第二章 数组。数组的长度固定，ArrayList 可以变长，数组下标从 0 开始。'].join('\n\n' + ' '.repeat(10) + '\n'.repeat(0) + 'x'.repeat(790) + '\n\n') }
    const hits = searchPassages([book], 'ArrayList 和数组有什么不同', 2)
    expect(hits[0]).toMatchObject({ materialId: 'm1', name: 'Java 程序设计.pdf' })
    expect(hits[0].text).toContain('ArrayList')
    expect(searchPassages([book], '今天天气如何', 2)).toEqual([])
  })
})
