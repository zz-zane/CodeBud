/**
 * 安装包不带 node_modules（package.json build.files 里 `!node_modules/**`），主进程用到的第三方包必须由
 * electron-vite 打进 out/main —— 也就是列在 electron.vite.config 的 externalizeDepsPlugin exclude 里。
 * 漏一个，开发模式和单测都正常（有 node_modules），装好的应用一启动就报 Cannot find module。
 * 2026-12-05 实测：ts-fsrs 漏了，0.2.10 / 0.2.11 安装版打不开。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '../../..')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (name === '__tests__' || name === 'node_modules') continue
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.ts$/.test(name)) out.push(p)
  }
  return out
}

describe('主进程依赖都打进包里', () => {
  it('src/main 与 src/shared 引用的 dependencies 都在 externalizeDepsPlugin 的 exclude 里', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    const deps = Object.keys(pkg.dependencies)
    const config = readFileSync(join(ROOT, readdirSync(ROOT).find((f) => f.startsWith('electron.vite.config'))!), 'utf8')
    const exclude = /externalizeDepsPlugin\(\{\s*exclude:\s*\[([^\]]*)\]/.exec(config)?.[1] ?? ''
    const bundled = new Set([...exclude.matchAll(/'([^']+)'/g)].map((m) => m[1]))

    const used = new Set<string>()
    for (const file of [...walk(join(ROOT, 'src/main')), ...walk(join(ROOT, 'src/shared'))]) {
      for (const m of readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'".][^'"]*)['"]/g)) {
        const name = m[1].startsWith('@') ? m[1].split('/').slice(0, 2).join('/') : m[1].split('/')[0]
        if (deps.includes(name)) used.add(name)
      }
    }
    expect([...used].filter((d) => !bundled.has(d))).toEqual([])
  })
})
