import { describe, expect, it } from 'vitest'
import { migratePlayground, readPlayground, writePlayground, PLAYGROUND_KEY } from '../playground-storage'

describe('练习场自动保存（docs/43 J8）', () => {
  it('存了再读回来一样', () => {
    const map = new Map<string, string>()
    const st = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) }
    const state = migratePlayground({ codes: { java: 'class Main {}', python: 'print(1)' }, javaFiles: [{ name: 'Main.java', code: 'class Main {}' }, { name: 'Student.java', code: 'class Student {}' }], activeJava: 'Student.java' })
    expect(writePlayground(state, st)).toBe(true)
    expect(readPlayground(st)).toEqual(state)
    expect(JSON.parse(map.get(PLAYGROUND_KEY)!).version).toBe(1)
  })
  it('坏数据逐项回默认：不安全 / 重名的文件丢掉，活动文件不存在就取第一个，没文件时用 codes.java 建 Main.java', () => {
    const s = migratePlayground({ codes: { java: 'X', c: 3 }, javaFiles: [{ name: '../evil.java', code: '' }, { name: 'A.java', code: 'a' }, { name: 'a.java', code: 'dup' }], activeJava: 'Nope.java' })
    expect(s.javaFiles).toEqual([{ name: 'A.java', code: 'a' }])
    expect(s.activeJava).toBe('A.java')
    expect(s.codes.c).toBe('')
    expect(migratePlayground({ codes: { java: 'J' } }).javaFiles).toEqual([{ name: 'Main.java', code: 'J' }])
  })
  it('读不到 / 不是 JSON：给默认，不抛', () => {
    expect(readPlayground({ getItem: () => null }).activeJava).toBe('Main.java')
    expect(readPlayground({ getItem: () => '{bad' }).javaFiles.length).toBe(1)
  })
})
