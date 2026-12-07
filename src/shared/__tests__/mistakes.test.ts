import { describe, expect, it } from 'vitest'
import {
  applyMistakeOp, applySorted, diffParts, emptyMistakes, fixedSample, MISTAKE_LIMITS, normalizeMistakes, parseMistakeOp,
  sampleAt, shouldAutoSort, splitMistakes, type MistakeFile, type MistakeOp
} from '../mistakes'

const AT = (d: number, m = 0): string => new Date(Date.UTC(2026, 11, d, 8, m)).toISOString()
const add = (f: MistakeFile, name: string, at: string, x: Partial<Extract<MistakeOp, { op: 'add' }>> = {}): MistakeFile =>
  applyMistakeOp(f, { op: 'add', lang: 'c', name, kind: 'typo', why: '', sample: sampleAt(`code ${at}`, 1, at), ...x }, at)

describe('记录与上限', () => {
  it('同一种只有一条：次数累加、留最近 3 次；没改好再跑只换写法', () => {
    let f = emptyMistakes()
    for (let m = 0; m < 5; m++) f = add(f, '少了分号', AT(1, m))
    f = add(f, '少了分号', AT(1, 9), { again: true })
    expect(f.items).toHaveLength(1)
    expect(f.items[0]).toMatchObject({ id: 'c:少了分号', count: 5, firstAt: AT(1, 0), lastAt: AT(1, 9) })
    expect(f.items[0].samples.map((s) => s.at)).toEqual([AT(1, 9), AT(1, 3), AT(1, 2)])
  })

  it('最多 100 种：满了丢次数最少、最久没犯的；写满也不到 1 MB', () => {
    let f = add(emptyMistakes(), '常犯', AT(1)); f = add(f, '常犯', AT(1, 1))
    const big = sampleAt(Array.from({ length: 9 }, () => '错'.repeat(900)).join('\n'), 4, AT(2), '对'.repeat(900))
    for (let i = 0; i < MISTAKE_LIMITS.items; i++) for (let k = 0; k < 3; k++) f = add(f, `错误${i}`, AT(2, i % 60), { sample: big, why: '因'.repeat(900) })
    for (let i = 0; i < 40; i++) f = applyMistakeOp(f, { op: 'pend', item: parsePend(i) }, AT(3))
    expect(f.items).toHaveLength(MISTAKE_LIMITS.items)
    expect(f.items.some((m) => m.name === '常犯')).toBe(false) // 只有 2 次，比每种 3 次的少
    expect(f.pending).toHaveLength(MISTAKE_LIMITS.pending)
    expect(Buffer.byteLength(JSON.stringify(normalizeMistakes(f)))).toBeLessThan(1_000_000)
  })

  it('14 天没犯或手动标记 → 已改掉；再犯回来', () => {
    let f = add(add(emptyMistakes(), '旧的', AT(1)), '新的', AT(20))
    expect(splitMistakes(f, Date.parse(AT(21))).done.map((m) => m.name)).toEqual(['旧的'])
    f = applyMistakeOp(f, { op: 'done', id: 'c:新的', done: true }, AT(21))
    expect(splitMistakes(f, Date.parse(AT(21))).active).toEqual([])
    expect(splitMistakes(add(f, '新的', AT(22)), Date.parse(AT(22))).active.map((m) => m.count)).toEqual([2])
  })

  it('坏入参拒绝；坏文件只丢坏条目', () => {
    for (const bad of [null, {}, { op: 'add', lang: 'go' }, { op: 'add', lang: 'c', kind: 'x', name: 'a', sample: sampleAt('a', 1, AT(1)) }, { op: 'fix', id: 'a' }]) expect(parseMistakeOp(bad)).toBeNull()
    const f = add(emptyMistakes(), '好的', AT(1))
    expect(normalizeMistakes({ ...f, items: [...f.items, { lang: 'c' }, null] }).items.map((m) => m.name)).toEqual(['好的'])
  })
})

const parsePend = (i: number) => ({ id: `p${i}`, at: AT(3, i % 60), lang: 'c' as const, error: 'e'.repeat(600), code: 'c'.repeat(1500), sample: null })

describe('写法对照', () => {
  it('只标出不同的那一段', () => {
    const show = (a: string, b: string | null): string => diffParts(a, b).map((p) => (p.kind === 'same' ? p.text : p.kind === 'wrong' ? `[-${p.text}]` : `[+${p.text}]`)).join('')
    expect(show('int n = sc.nextInt()', 'int n = sc.nextInt();')).toBe('int n = sc.nextInt()[+;]')
    expect(show('for (int i = 0; i <= a.length; i++)', 'for (int i = 0; i < a.length; i++)')).toBe('for (int i = 0; i [-<=][+<] a.length; i++)')
    expect(show('print(i)', '    print(i)')).toBe('[+    ]print(i)')
    expect(show('Sytem.out', 'System.out')).toBe('[-Sytem][+System].out')
    expect(show('x', null)).toBe('x')
  })

  it('以实际改动的那一行为准；少写一整行也认；重写不算', () => {
    expect(fixedSample('int a = 1\nreturn a;', 'int a = 1;\nreturn a;', AT(1))).toMatchObject({ lineNo: 1, wrong: 'int a = 1', fixed: 'int a = 1;', after: 'return a;' })
    expect(fixedSample('if (a) {\n  b();\n', 'if (a) {\n  b();\n}\n', AT(1))).toMatchObject({ lineNo: 3, wrong: '', fixed: '}', before: 'if (a) {\n  b();' })
    expect(fixedSample('a\nb\nc\nd\ne', '1\n2\n3\n4\n5', AT(1))).toBeNull()
    expect(fixedSample('a', 'a', AT(1))).toBeNull()
    expect(fixedSample('print(x)', 'while True: pass', AT(1))).toBeNull()
  })
})

describe('AI 整理', () => {
  it('归类进已有的种类；跳过的丢掉；没提到的留着；乱答不动', () => {
    let f = add(emptyMistakes(), '数组多走一格', AT(1), { kind: 'logic' })
    for (const id of ['a', 'b', 'c']) f = applyMistakeOp(f, { op: 'pend', item: { id, at: AT(2), lang: 'c', error: 'x', code: 'one\ntwo', sample: null } }, AT(2))
    const answer = '```json\n' + JSON.stringify([{ id: 'a', name: '数组多走一格', kind: 'logic', line: 2, fixed: 'TWO', why: '因为' }, { id: 'b', skip: true }, { id: 'zz', name: 'x', kind: 'typo' }]) + '\n```'
    const r = applySorted(f, answer, AT(3))!
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ count: 2, why: '因为' })
    expect(r.items[0].samples[0]).toMatchObject({ lineNo: 2, wrong: 'two', fixed: 'TWO' })
    expect(r.pending.map((p) => p.id)).toEqual(['c'])
    expect(r.sorted).toEqual({ at: AT(3), count: 1 })
    expect(applySorted(f, '我不知道', AT(3))).toBeNull()
  })

  it('攒够 5 条或有隔天的才自动整理；关掉就不', () => {
    let f = applyMistakeOp(emptyMistakes(), { op: 'pend', item: parsePend(0) }, AT(3))
    expect(shouldAutoSort(f, Date.parse(AT(3, 30)))).toBe(false)
    expect(shouldAutoSort(f, Date.parse(AT(5)))).toBe(true)
    for (let i = 1; i < 5; i++) f = applyMistakeOp(f, { op: 'pend', item: parsePend(i) }, AT(3))
    expect(shouldAutoSort(f, Date.parse(AT(3, 30)))).toBe(true)
    expect(shouldAutoSort({ ...f, auto: false }, Date.parse(AT(5)))).toBe(false)
  })
})
