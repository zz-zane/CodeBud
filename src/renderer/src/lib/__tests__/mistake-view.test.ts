import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'
import type { Mistake, MistakeSample } from '../../../../shared/mistakes'
import {
  collapsedDiffParts,
  contextLines,
  countMistakesByKind,
  filterMistakesByKind,
  formatMistakeDate,
  visibleSpaces
} from '../mistake-view'

const ROOT = resolve(__dirname, '../..')

function makeSample(partial: Partial<MistakeSample> = {}): MistakeSample {
  return {
    at: '2026-12-07T04:00:00.000Z',
    lineNo: 5,
    wrong: '    for (int i = 0; i <= a.length; i++) {',
    fixed: '    for (int i = 0; i < a.length; i++) {',
    before: '    int[] a = {3, 1, 4, 1, 5};',
    after: '        System.out.println(a[i]);',
    ...partial
  }
}

function makeMistake(partial: Partial<Mistake> = {}): Mistake {
  return {
    id: 'java:少了分号',
    lang: 'java',
    name: '少了分号',
    kind: 'typo',
    count: 3,
    firstAt: '2026-12-01T04:00:00.000Z',
    lastAt: '2026-12-07T04:00:00.000Z',
    doneAt: null,
    why: '每条语句末尾需要分号。',
    samples: [makeSample()],
    ...partial
  }
}

describe('mistake-view 纯逻辑', () => {
  it('formatMistakeDate：按北京时间返回 今天 / 昨天 / M 月 D 日', () => {
    // 2026-12-07T01:00:00Z = 北京时间 2026-12-07 09:00
    expect(formatMistakeDate('2026-12-07T01:00:00.000Z', '2026-12-07')).toBe('今天')
    // 2026-12-06T16:30:00Z = 北京时间 2026-12-07 00:30（跨零点后仍是今天）
    expect(formatMistakeDate('2026-12-06T16:30:00.000Z', '2026-12-07')).toBe('今天')
    // 2026-12-06T10:00:00Z = 北京时间 2026-12-06 18:00
    expect(formatMistakeDate('2026-12-06T10:00:00.000Z', '2026-12-07')).toBe('昨天')
    expect(formatMistakeDate('2026-12-05T04:00:00.000Z', '2026-12-07')).toBe('12 月 5 日')
    expect(formatMistakeDate('2026-11-30T04:00:00.000Z', '2026-12-07')).toBe('11 月 30 日')
    expect(formatMistakeDate('not-a-date', '2026-12-07')).toBe('')
  })

  it('visibleSpaces：空格与制表符转为可见中点', () => {
    expect(visibleSpaces('    ')).toBe('····')
    expect(visibleSpaces('\t')).toBe('····')
  })

  it('collapsedDiffParts：裁掉非错误的前导缩进，保留真正差异', () => {
    const parts = collapsedDiffParts(
      '    for (int i = 0; i <= a.length; i++) {',
      '    for (int i = 0; i < a.length; i++) {'
    )
    expect(parts[0]).toEqual({ kind: 'same', text: 'for (int i = 0; i ' })
    expect(parts[1]).toEqual({ kind: 'wrong', text: '<=' })
    expect(parts[2]).toEqual({ kind: 'right', text: '<' })
    expect(parts[3]).toEqual({ kind: 'same', text: ' a.length; i++) {' })
  })

  it('collapsedDiffParts：前导缩进本身就是错因时保留并用 · 标出', () => {
    const parts = collapsedDiffParts('print(i)', '    print(i)')
    expect(parts).toEqual([
      { kind: 'right', text: '····' },
      { kind: 'same', text: 'print(i)' }
    ])
  })

  it('collapsedDiffParts：fixed 为 null 时裁前导缩进并原样显示 wrong', () => {
    expect(collapsedDiffParts('    int n = sc.nextInt()', null)).toEqual([
      { kind: 'same', text: 'int n = sc.nextInt()' }
    ])
  })

  it('contextLines：裁掉公共前导缩进、保留相对层次并正确编号，空 before/after 不生成空行', () => {
    const lines = contextLines(makeSample())
    expect(lines.map((l) => [l.lineNo, l.isTarget])).toEqual([
      [4, false],
      [5, true],
      [6, false]
    ])
    // 公共 4 空格被裁掉，第 6 行的相对 4 空格缩进保留
    expect(lines[0].text).toBe('int[] a = {3, 1, 4, 1, 5};')
    expect(lines[1].parts?.[0].text).toBe('for (int i = 0; i ')
    expect(lines[2].text).toBe('    System.out.println(a[i]);')

    const single = contextLines(makeSample({ lineNo: 1, before: '', after: '' }))
    expect(single).toHaveLength(1)
    expect(single[0].lineNo).toBe(1)
  })

  it('countMistakesByKind 与 filterMistakesByKind', () => {
    const list = [
      makeMistake({ id: 'java:少了分号', kind: 'typo' }),
      makeMistake({ id: 'c:用了中文标点', kind: 'typo' }),
      makeMistake({ id: 'py:缩进不对', kind: 'structure' })
    ]
    expect(countMistakesByKind(list)).toEqual({ typo: 2, structure: 1, usage: 0, logic: 0 })
    expect(filterMistakesByKind(list, 'all')).toHaveLength(3)
    expect(filterMistakesByKind(list, 'typo')).toHaveLength(2)
    expect(filterMistakesByKind(list, 'logic')).toHaveLength(0)
  })
})

describe('常犯错误界面契约', () => {
  it('MistakeRow 支持展开/收起、diff 高亮与手机端隐藏改掉按钮', () => {
    const src = readFileSync(resolve(ROOT, 'components/domain/MistakeRow.vue'), 'utf8')
    expect(src).toContain(':aria-expanded="open"')
    expect(src).toContain('diff-wrong')
    expect(src).toContain('diff-right')
    expect(src).toContain('v-if="!remote && (!isDone || mistake.doneAt)"')
    expect(src).toContain('practiseMistakes([mistake])')
    expect(src).toContain('askAboutMistake(mistake)')
  })

  it('MistakesView 包含全部 4 类筛选、已改掉切换、整理按钮、自动整理开关与空态引导', () => {
    const src = readFileSync(resolve(ROOT, 'views/MistakesView.vue'), 'utf8')
    expect(src).toContain('MISTAKE_KINDS')
    expect(src).toContain('mistakes-done-toggle')
    expect(src).toContain('mistakes-sort-now')
    expect(src).toContain('<MiSwitch')
    expect(src).toContain("router.push('/playground')")
  })

  it('ReviewView 在主状态分支之后挂常犯错误入口（空课状态也显示）', () => {
    const src = readFileSync(resolve(ROOT, 'views/ReviewView.vue'), 'utf8')
    const emptyIdx = src.indexOf('v-else-if="pool === 0"')
    const startIdx = src.indexOf('class="review-start"')
    const sectionIdx = src.indexOf('data-testid="review-mistakes-section"')
    expect(emptyIdx).toBeGreaterThan(-1)
    expect(startIdx).toBeGreaterThan(emptyIdx)
    expect(sectionIdx).toBeGreaterThan(startIdx)
    expect(src).toContain("router.push('/review/mistakes')")
  })

  it('router 与 App PHONE_TITLES 已注册 /review/mistakes', () => {
    const routerSrc = readFileSync(resolve(ROOT, 'router/index.ts'), 'utf8')
    const appSrc = readFileSync(resolve(ROOT, 'App.vue'), 'utf8')
    expect(routerSrc).toContain("path: '/review/mistakes'")
    expect(routerSrc).toContain("name: 'review-mistakes'")
    expect(appSrc).toContain("'review-mistakes': MISTAKES.TITLE")
  })
})
