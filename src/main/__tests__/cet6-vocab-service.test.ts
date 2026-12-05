import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCet6VocabService } from '../cet6-vocab'

const input = { text: 'resilient', context: 'Children are resilient.', source: { examId: '2026-06-1', sectionType: 'reading' } }
const dirs: string[] = []
function service(dir = mkdtempSync(join(tmpdir(), 'cet6-vocab-'))): ReturnType<typeof createCet6VocabService> {
  dirs.push(dir)
  return createCet6VocabService(dir, async () => ({ ok: true, text: '{"phonetic":"/rɪˈzɪliənt/","pos":"adj.","meaning":"有韧性的"}' }))
}
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('生词本：查释义不自动加入，点「加入」才加', () => {
  it('查释义返回释义但不写进生词本', async () => {
    const s = service()
    const res = await s.lookup(input)
    expect(res.ok && res.entry.gloss?.meaning).toBe('有韧性的')
    expect(res.ok && res.added).toBe(false)
    expect(s.list()).toHaveLength(0)
  })

  it('查过再加入：带上刚查到的释义，不用再问 AI', async () => {
    const s = service()
    await s.lookup(input)
    const entries = s.add(input)
    expect(entries).toHaveLength(1)
    expect(entries[0].gloss?.meaning).toBe('有韧性的')
  })

  it('已在生词本的词再查一次会刷新它的释义', async () => {
    const s = service()
    s.add(input)
    expect(s.list()[0].gloss).toBeNull()
    await s.lookup(input)
    expect(s.list()[0].gloss?.meaning).toBe('有韧性的')
  })
})

describe('存档保护（2026-12-05 Codex 后端检查）', () => {
  it('主文件结构坏了：读回 .bak，写入也不会用空表盖掉备份', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cet6-vocab-'))
    const good = service(dir)
    good.add(input)
    const valid = readFileSync(join(dir, 'cet6-vocab.json'), 'utf-8')
    writeFileSync(join(dir, 'cet6-vocab.json.bak'), valid)
    writeFileSync(join(dir, 'cet6-vocab.json'), JSON.stringify({ version: 3, entries: { bad: true } }))
    const s = service(dir)
    expect(s.list()).toHaveLength(1)
    s.setPrefs({ dailyNew: 10 })
    expect(JSON.parse(readFileSync(join(dir, 'cet6-vocab.json'), 'utf-8')).entries).toHaveLength(1)
  })

  it('更新版本程序写的文件：拒绝降版写回', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cet6-vocab-'))
    writeFileSync(join(dir, 'cet6-vocab.json'), JSON.stringify({ version: 4, entries: [], future: 1 }))
    expect(() => service(dir).setPrefs({ dailyNew: 10 })).toThrow()
    expect(JSON.parse(readFileSync(join(dir, 'cet6-vocab.json'), 'utf-8')).future).toBe(1)
  })

  it('撤回时卡片已被另一端重评：冲突，不覆盖', () => {
    const s = service()
    const id = s.add(input)[0].id
    const mine = s.update(id, { grade: 'good' })[0].review
    s.update(id, { grade: 'easy' }) // 另一端
    expect(() => s.update(id, { restore: null, expect: mine })).toThrow('conflict')
    expect(s.list()[0].review?.reps).toBe(2)
    const theirs = s.list()[0].review
    expect(s.update(id, { restore: mine, expect: theirs })[0].review).toEqual(mine)
  })
})
