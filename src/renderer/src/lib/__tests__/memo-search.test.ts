/**
 * 备忘录的搜索与筛选（src/renderer/src/lib/memo-search.ts）
 *
 * 【这个文件在守什么】
 * 备忘录只有几十条，但**搜索是唯一一个"看结果才知道对不对"的动作**：
 * 没搜到东西时，界面和"我没有这条笔记"长得一模一样。所以这里每条正向断言
 * 都配一条**必不匹配的对照**（先喂一条不匹配的，确认它真的不算命中，
 * 再喂匹配的）—— 不然「返回数组里有它」这种断言，在一个恒返回全量的
 * 假实现上也是绿的。
 */
import { describe, expect, it } from 'vitest'
import { MEMO_KIND_ALL, memoSummary, searchMemo } from '../memo-search'
import type { MemoItem } from '../../../../shared/types'

function item(id: string, over: Partial<MemoItem> = {}): MemoItem {
  return { id, kind: 'code', title: '', body: '', createdAt: 0, updatedAt: 0, ...over }
}

const PY = item('m1', { kind: 'code', title: '列表去重', body: "seen = set()\nfor x in xs:" })
const TIP = item('m2', { kind: 'knowledge', title: 'Python 的 GIL', body: '同一时刻只有一个线程在跑字节码' })

describe('searchMemo（搜索 + 分类过滤）', () => {
  it('★ 命中：不匹配的词先给出空数组，匹配的词给出那条，顺序与入参一致', () => {
    const items = [PY, TIP]
    expect(searchMemo(items, 'zzz-不存在-zzz')).toEqual([]) // 必不匹配的对照
    expect(searchMemo(items, 'gIL').map((i) => i.id)).toEqual(['m2'])
    expect(searchMemo(items, 'set').map((i) => i.id)).toEqual(['m1'])
    // 两条都中的词：顺序 = 入参顺序（列表的顺序是它自己的事，搜索不许打乱）
    const both = item('m5', { kind: 'code', title: 'Python 小抄', body: 'x = 1' })
    expect(searchMemo([both, TIP, PY], 'python').map((i) => i.id)).toEqual(['m5', 'm2'])
  })

  it('★ 无匹配 → **空数组**（不是 null、不是全量）', () => {
    expect(searchMemo([PY, TIP], '绝对不会出现的词')).toEqual([])
  })

  it('空查询 → 全部（保持原顺序）；空表 → 空数组', () => {
    expect(searchMemo([PY, TIP], '').map((i) => i.id)).toEqual(['m1', 'm2'])
    expect(searchMemo([PY, TIP], '   ').map((i) => i.id)).toEqual(['m1', 'm2'])
    expect(searchMemo([], 'anything')).toEqual([])
  })

  it('分类过滤：code / knowledge 各只给自己的；「全部」那一档不筛', () => {
    const items = [PY, TIP]
    expect(searchMemo(items, '', 'code').map((i) => i.id)).toEqual(['m1'])
    expect(searchMemo(items, '', 'knowledge').map((i) => i.id)).toEqual(['m2'])
    expect(searchMemo(items, '', MEMO_KIND_ALL).map((i) => i.id)).toEqual(['m1', 'm2'])
  })

  it('搜索词与分类**同时**生效（不是二选一）', () => {
    const items = [PY, TIP]
    // 'python' 两条都沾（PY 的正文里没有，TIP 标题里有）—— 所以这里挑一条只有
    // PY 有的词，再让分类把它筛掉：结果必须是空数组，而不是"分类没生效"
    expect(searchMemo(items, 'seen', 'knowledge')).toEqual([])
    expect(searchMemo(items, 'seen', 'code').map((i) => i.id)).toEqual(['m1'])
  })
})

describe('memoSummary（列表行的正文摘要）', () => {
  it('取正文**第一行非空内容**（多行代码只露一行），两头空白去掉', () => {
    expect(memoSummary(item('m1', { body: '\n\n  第一行有字  \n第二行' }))).toBe('第一行有字')
  })

  it('空正文 / 全是空白 → 空串（调用方据此退回占位文案）', () => {
    expect(memoSummary(item('m1', { body: '' }))).toBe('')
    expect(memoSummary(item('m1', { body: ' \n\t\n ' }))).toBe('')
  })

  it('超长截断并加省略号（列表行只给一眼，不给一整段）', () => {
    const long = 'x'.repeat(200)
    const out = memoSummary(item('m1', { body: long }), 80)
    expect(out).toHaveLength(81) // 80 + 省略号
    expect(out.endsWith('…')).toBe(true)
    // 边界：恰好 max 不截（对照 —— 截断逻辑不能把不长的也砍了）
    expect(memoSummary(item('m1', { body: 'y'.repeat(80) }), 80)).toHaveLength(80)
  })
})
