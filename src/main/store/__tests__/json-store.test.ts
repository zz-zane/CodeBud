import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createJsonStore, isNewerFile } from '../json-store'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'miai-store-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('json-store 原子写', () => {
  it('写读往返', () => {
    const s = createJsonStore<{ learned: string[] }>(dir, 'p.json')
    expect(s.read()).toBeNull()
    s.write({ learned: ['a'] })
    expect(s.read()).toEqual({ learned: ['a'] })
    // 连续写两次内容正确覆盖
    s.write({ learned: ['a', 'b'] })
    expect(s.read()).toEqual({ learned: ['a', 'b'] })
  })

  it('主文件损坏时回退 .bak 并抢救', () => {
    const s = createJsonStore<{ learned: string[] }>(dir, 'p.json')
    s.write({ learned: ['a'] })
    s.write({ learned: ['a', 'b'] }) // 产生 .bak（旧主文件副本 = ['a']）
    writeFileSync(join(dir, 'p.json'), '{{{ 损坏的 JSON')
    expect(s.read()).toEqual({ learned: ['a'] })
    // 抢救后主文件恢复为合法 JSON（备份内容）
    expect(existsSync(join(dir, 'p.json'))).toBe(true)
    const repaired = JSON.parse(readFileSync(join(dir, 'p.json'), 'utf-8'))
    expect(repaired).toEqual({ learned: ['a'] })
    const preserved = readdirSync(dir).find(name => name.startsWith('p.json.corrupt-'))
    expect(preserved).toBeTruthy()
    expect(readFileSync(join(dir, preserved!), 'utf8')).toBe('{{{ 损坏的 JSON')
  })

  it('主文件与备份都损坏时先保留原件，再允许重建', () => {
    const s = createJsonStore<{ learned: string[] }>(dir, 'p.json')
    s.write({ learned: ['a'] })
    writeFileSync(join(dir, 'p.json'), 'bad')
    writeFileSync(join(dir, 'p.json.bak'), 'also bad')
    expect(s.read()).toBeNull()
    expect(readFileSync(join(dir, 'p.json'), 'utf8')).toBe('bad')
    expect(readdirSync(dir).some(name => name.startsWith('p.json.corrupt-'))).toBe(true)
    expect(readdirSync(dir).some(name => name.startsWith('p.json.bak.corrupt-'))).toBe(true)
    s.write({ learned: [] })
    expect(s.read()).toEqual({ learned: [] })
  })

  it('目录不存在时 write 自动创建', () => {
    const deep = join(dir, 'sub', 'deep')
    const s = createJsonStore<{ x: number }>(deep, 'c.json')
    s.write({ x: 1 })
    expect(s.read()).toEqual({ x: 1 })
  })
})

describe('json-store：主文件和备份都坏时', () => {
  it('反复读不会无限复制坏文件；写入时不拿坏主文件覆盖备份', () => {
    const s = createJsonStore<{ v: number }>(dir, 'a.json')
    writeFileSync(join(dir, 'a.json'), '{bad')
    writeFileSync(join(dir, 'a.json.bak'), '{also bad')
    expect(s.read()).toBeNull()
    expect(s.read()).toBeNull()
    expect(readdirSync(dir).filter((f) => f.includes('.corrupt-'))).toHaveLength(2)
    s.write({ v: 1 })
    expect(readFileSync(join(dir, 'a.json.bak'), 'utf8')).toBe('{also bad')
    expect(s.read()).toEqual({ v: 1 })
  })
})

describe('isNewerFile', () => {
  it('只有 version 比本程序认识的大才算新版文件', () => {
    expect(isNewerFile({ version: 6 }, 5)).toBe(true)
    expect(isNewerFile({ version: 5 }, 5)).toBe(false)
    expect(isNewerFile({}, 5)).toBe(false)
    expect(isNewerFile(null, 5)).toBe(false)
  })
})
