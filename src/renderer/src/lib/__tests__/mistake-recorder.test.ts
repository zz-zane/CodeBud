import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { applyMistakeOp, emptyMistakes, type MistakeFile, type MistakeOp } from '../../../../shared/mistakes'
import type { ErrorLib, RunResult } from '../../../../shared/types'
import { recordAiEdit, recordRightOutput, recordRun, recordWrongOutput } from '../mistake-recorder'

const LIB = {
  c: [
    { pattern: "expected ';'", title: 't', explain: 'e', fixHint: 'f', name: '少了分号', kind: 'typo' },
    { pattern: 'no such tool', title: 't', explain: 'e', fixHint: 'f' }
  ]
} as ErrorLib
const res = (x: Partial<RunResult>): RunResult => ({ ok: false, phase: 'compile', stdout: '', stderr: '', exitCode: 1, durationMs: 1, timedOut: false, truncated: false, ...x }) as RunResult
const SEMI = res({ stderr: "main.c:2:3: error: expected ';' before 'return'" })
const OK = res({ ok: true, phase: 'run', exitCode: 0 })
const f = (code: string) => [{ name: 'main.c', code }]

describe('运行结果记成常犯错误', () => {
  let disk: MistakeFile, writes: number, scope = 0
  beforeEach(() => {
    setActivePinia(createPinia()); disk = emptyMistakes(); writes = 0; scope++
    ;(globalThis as unknown as { window: unknown }).window = { miai: { mistakes: { apply: async (op: MistakeOp) => { writes++; return (disk = applyMistakeOp(disk, op, new Date().toISOString())) } } } }
  })
  const run = (r: RunResult, code: string) => recordRun(`t${scope}`, 'c', r, f(code), LIB)

  it('改好之前反复运行只算一次，改好时补上正确写法；下次再犯是第 2 次', async () => {
    expect((await run(SEMI, 'int a = 1\nreturn a;'))?.count).toBe(1)
    await run(SEMI, 'int a = 1\nreturn a;')
    expect(writes).toBe(1) // 没改就再跑：不写盘
    expect((await run(SEMI, 'int ab = 1\nreturn a;'))?.count).toBe(1)
    expect(await run(OK, 'int ab = 1;\nreturn a;')).toBeNull()
    expect(disk.items[0]).toMatchObject({ name: '少了分号', count: 1 })
    expect(disk.items[0].samples).toMatchObject([{ lineNo: 1, wrong: 'int ab = 1', fixed: 'int ab = 1;' }])
    expect((await run(SEMI, 'int b = 2\nreturn b;'))?.count).toBe(2)
  })

  it('环境问题、手动停止、程序自己返回非零都不记', async () => {
    for (const r of [res({ envIssue: true }), res({ canceled: true, stderr: "expected ';'" }), res({ phase: 'run', exitCode: 8 }), res({ stderr: 'no such tool' })]) await run(r, 'x')
    expect(writes).toBe(0)
  })

  it('规则认不出的、崩溃、超时先放着等归类；同一次只占一条，改好后带上写法', async () => {
    await run(res({ stderr: 'main.c:1:1: error: something new 12' }), 'int x = y')
    await run(res({ stderr: 'main.c:1:1: error: something new 13' }), 'int xx = y')
    await run(OK, 'int xx = 3')
    expect(disk.pending).toHaveLength(1)
    expect(disk.pending[0].sample).toMatchObject({ wrong: 'int xx = y', fixed: 'int xx = 3' })
    await run(res({ phase: 'run', exitCode: 0xc0000005 }), '*p = 1;')
    await run(res({ phase: 'run', timedOut: true }), 'while(1);')
    expect(disk.pending).toHaveLength(3)
  })

  it('输出不对的题改对后补写法；AI 改过的代码也记，报错还开着时不重复记', async () => {
    await recordWrongOutput(`o${scope}`, 'c', 'for (i = 0; i <= 3; i++)', '3', '4')
    await recordRightOutput(`o${scope}`, 'for (i = 0; i < 3; i++)')
    expect(disk.pending).toMatchObject([{ sample: { wrong: 'for (i = 0; i <= 3; i++)', fixed: 'for (i = 0; i < 3; i++)' } }])
    recordAiEdit('java', 'if (a = b) {}', 'if (a == b) {}')
    await Promise.resolve(); await Promise.resolve()
    expect(disk.pending).toHaveLength(2)
    await recordRun('playground:c', 'c', SEMI, f('int a = 1'), LIB)
    recordAiEdit('c', 'int a = 1', 'int a = 1;')
    await Promise.resolve(); await Promise.resolve()
    expect(disk.pending).toHaveLength(2)
  })
})
