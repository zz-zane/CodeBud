import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'
import { diffNumberRoll, prefersReducedMotion, tokenizeNumberRoll } from '../number-roll'

const ROOT = resolve(__dirname, '../..')

describe('MiNumberRoll 纯逻辑（number-roll.ts）', () => {
  it('tokenizeNumberRoll：拆分静态文本与按个位右对齐的数字位', () => {
    const tokens = tokenizeNumberRoll('第 2 / 15 题')
    expect(tokens.map((t) => t.kind)).toEqual(['text', 'group', 'text', 'group', 'text'])
    const g0 = tokens[1]
    const g1 = tokens[3]
    if (g0.kind !== 'group' || g1.kind !== 'group') throw new Error('expected group')
    expect(g0.digits).toEqual([{ key: 'g0-p0', char: '2', place: 0 }])
    expect(g1.digits).toEqual([
      { key: 'g1-p1', char: '1', place: 1 },
      { key: 'g1-p0', char: '5', place: 0 }
    ])
  })

  it('只滚动变化的那一位：12 → 13 时十位不变、仅个位变化', () => {
    const [g] = diffNumberRoll(12, 13)
    expect(g.direction).toBe('up')
    expect(g.removedPlaces).toEqual([])
    expect(g.digits).toEqual([
      { key: 'g0-p1', place: 1, prev: '1', next: '1', changed: false, entered: false },
      { key: 'g0-p0', place: 0, prev: '2', next: '3', changed: true, entered: false }
    ])
  })

  it('数值减小方向为 down：20 → 19 两位均变化且向下滚动', () => {
    const [g] = diffNumberRoll(20, 19)
    expect(g.direction).toBe('down')
    expect(g.digits.every((d) => d.changed)).toBe(true)
  })

  it('位数增加（9 → 10）：个位原位滚动，十位标记为新增进入', () => {
    const [g] = diffNumberRoll(9, 10)
    expect(g.direction).toBe('up')
    expect(g.removedPlaces).toEqual([])
    expect(g.digits).toEqual([
      { key: 'g0-p1', place: 1, prev: null, next: '1', changed: false, entered: true },
      { key: 'g0-p0', place: 0, prev: '9', next: '0', changed: true, entered: false }
    ])
  })

  it('位数减少（10 → 9）：记录被移除的十位，个位保持 key 滚动', () => {
    const [g] = diffNumberRoll(10, 9)
    expect(g.direction).toBe('down')
    expect(g.removedPlaces).toEqual([1])
    expect(g.digits).toEqual([
      { key: 'g0-p0', place: 0, prev: '0', next: '9', changed: true, entered: false }
    ])
  })

  it('多组数字文案（第 1 / 5 题 → 第 2 / 5 题）：仅第一组滚动，第二组不动', () => {
    const diffs = diffNumberRoll('第 1 / 5 题', '第 2 / 5 题')
    expect(diffs).toHaveLength(2)
    expect(diffs[0].direction).toBe('up')
    expect(diffs[0].digits[0].changed).toBe(true)
    expect(diffs[1].direction).toBe('none')
    expect(diffs[1].digits[0].changed).toBe(false)
  })

  it('边界值：空字串、负数、小数、纯文字与带数字文案互切', () => {
    expect(tokenizeNumberRoll('')).toEqual([])
    expect(diffNumberRoll('', '')).toEqual([])

    const neg = tokenizeNumberRoll(-42)
    expect(neg.map((t) => t.kind)).toEqual(['text', 'group'])
    if (neg[0].kind !== 'text' || neg[1].kind !== 'group') throw new Error('expected neg tokens')
    expect(neg[0].text).toBe('-')
    expect(neg[1].raw).toBe('42')

    const dec = tokenizeNumberRoll('3.14')
    expect(dec.map((t) => t.kind)).toEqual(['group', 'text', 'group'])
    const decDiff = diffNumberRoll('3.14', '3.25')
    expect(decDiff).toHaveLength(2)
    expect(decDiff[0].direction).toBe('none')
    expect(decDiff[1].direction).toBe('up')
    expect(decDiff[1].digits.every((d) => d.changed)).toBe(true)

    const textToNum = diffNumberRoll('题库为空', '共 10 题')
    expect(textToNum).toHaveLength(1)
    expect(textToNum[0].direction).toBe('up')
    expect(textToNum[0].digits.map((d) => d.next)).toEqual(['1', '0'])
    expect(diffNumberRoll('共 10 题', '题库为空')).toEqual([])
  })

  it('无障碍与减弱动效：读屏只读到一份最终值，motion.css 减弱区块零遗漏', () => {
    expect(prefersReducedMotion()).toBe(false)
    const comp = readFileSync(resolve(ROOT, 'components/base/MiNumberRoll.vue'), 'utf8')
    const motion = readFileSync(resolve(ROOT, 'styles/motion.css'), 'utf8')
    expect(comp).toContain('tabular-nums')
    expect(comp).toContain('mi-nr-up')
    // 读屏层只保留一份 {{ value }}，整个滚动视觉层挂 aria-hidden="true"
    expect(comp).toContain('<span class="mi-nr-sr">{{ value }}</span>')
    expect(comp).toContain('<span class="mi-nr-visual" aria-hidden="true">')
    expect(comp.match(/class="mi-nr-sr"/g)).toHaveLength(1)

    const reduceStart = motion.indexOf('@media (prefers-reduced-motion: reduce)')
    expect(reduceStart).toBeGreaterThan(-1)
    const reduceBlock = motion.slice(reduceStart)
    expect(reduceBlock).toContain('animation-delay: 0s !important')
    expect(reduceBlock).toContain('.learned-check-path')
    expect(reduceBlock).toContain('.markdown-body .code-copy.copied .check-icon polyline')
    expect(reduceBlock).toContain('.markdown-body .edit-card.is-applied::after')
  })
})
