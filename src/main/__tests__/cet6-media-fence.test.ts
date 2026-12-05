/**
 * 听力目录经手机连接对外提供：只放音频，且按真实路径围栏（2026-12-05 Codex 后端检查）。
 * 用户自选的目录里可能有非音频文件，或指向目录外的快捷方式（junction / 符号链接）。
 */
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {}, BrowserWindow: {}, dialog: {}, protocol: {} }))
const { cet6AssetResponse } = await import('../cet6')

const tmp = mkdtempSync(join(tmpdir(), 'miai-media-'))
const root = join(tmp, 'media')
const outside = join(tmp, 'outside')
mkdirSync(join(root, '2025.06 第1套'), { recursive: true })
mkdirSync(outside)
writeFileSync(join(root, '2025.06 第1套', '听力.mp3'), 'ID3')
writeFileSync(join(root, 'notes.txt'), 'secret')
writeFileSync(join(outside, 'leak.mp3'), 'ID3')
symlinkSync(outside, join(root, 'link'), 'junction')
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const get = (pathname: string) =>
  cet6AssetResponse({ kind: 'media', pathname, method: 'GET', range: null }, { dataRoot: tmp, mediaRoot: root }, {})

describe('听力资源围栏', () => {
  it('目录里的音频照常提供', async () => {
    const r = await get('/' + encodeURIComponent('2025.06 第1套') + '/' + encodeURIComponent('听力.mp3'))
    expect(r.status).toBe(200)
  })
  it('非音频文件拒绝', async () => {
    expect((await get('/notes.txt')).status).toBe(403)
  })
  it('经由指向目录外的链接读音频也拒绝', async () => {
    expect((await get('/link/leak.mp3')).status).toBe(403)
  })
})
