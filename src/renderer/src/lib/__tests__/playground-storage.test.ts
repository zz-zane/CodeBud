import { describe, expect, it } from 'vitest'
import { migratePlayground, readPlayground, writePlayground, PLAYGROUND_KEY } from '../playground-storage'

describe('练习场自动保存（docs/43 J8、docs/45）', () => {
  it('存了再读回来一样', () => {
    const map = new Map<string, string>()
    const st = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) }
    const state = migratePlayground({ version: 2, projects: { c: { files: [{ name: 'main.c', code: 'a' }, { name: 'util.h', code: 'b' }], active: 'util.h' } } })
    expect(state.c.active).toBe('util.h')
    expect(writePlayground(state, st)).toBe(true)
    expect(readPlayground(st)).toEqual(state)
    expect(JSON.parse(map.get(PLAYGROUND_KEY)!).version).toBe(2)
  })
  it('0.2.19 的 v1 数据升级不丢：Java 多文件和其余三格代码都在', () => {
    const s = migratePlayground({ version: 1, codes: { c: 'C', cpp: 'CPP', java: 'S', python: 'PY' }, javaFiles: [{ name: 'Main.java', code: 'M' }, { name: 'Student.java', code: 'S' }], activeJava: 'Student.java' })
    expect(s.java).toEqual({ files: [{ name: 'Main.java', code: 'M' }, { name: 'Student.java', code: 'S' }], active: 'Student.java' })
    expect(s.c).toEqual({ files: [{ name: 'main.c', code: 'C' }], active: 'main.c' })
    expect(s.cpp.files[0].code).toBe('CPP')
    expect(s.python.files[0]).toEqual({ name: 'main.py', code: 'PY' })
    expect(migratePlayground({ codes: { java: 'J' } }).java.files).toEqual([{ name: 'Main.java', code: 'J' }])
  })
  it('坏数据逐项回默认：不安全 / 重名的文件丢掉，活动文件不存在就取第一个', () => {
    const s = migratePlayground({ projects: { java: { files: [{ name: '../evil.java', code: '' }, { name: 'A.java', code: 'a' }, { name: 'a.java', code: 'dup' }, null], active: 'Nope.java' }, c: 3 } })
    expect(s.java).toEqual({ files: [{ name: 'A.java', code: 'a' }], active: 'A.java' })
    expect(s.c.files).toEqual([{ name: 'main.c', code: '' }])
  })
  it('读不到 / 不是 JSON：给默认，不抛', () => {
    expect(readPlayground({ getItem: () => null }).java.active).toBe('Main.java')
    expect(readPlayground({ getItem: () => '{bad' }).python.files.length).toBe(1)
  })
})
