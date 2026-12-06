/**
 * AI 改代码（docs/44 §3）：AI 用「查找 / 替换」块给改动，界面显示成改动卡片，学员点「应用」才改。
 *
 * 格式（一个 edit 围栏一个文件，里面可有多处改动）：
 * ```edit:Main.java
 * <<<<<<< 原
 * 原来的几行（必须和文件里逐字一致）
 * =======
 * 改成的几行
 * >>>>>>> 改
 * ```
 */
export interface EditHunk { search: string; replace: string }
export interface FileEdit { file: string; hunks: EditHunk[] }

export const EDIT_FENCE = 'edit:'
const HUNK = /<<<<<<< 原\r?\n([\s\S]*?)\r?\n?=======\r?\n([\s\S]*?)\r?\n?>>>>>>> 改/g

/** 解析一个 edit 围栏的正文（不含 ``` 那两行） */
export function parseEditBody(body: string): EditHunk[] {
  const hunks: EditHunk[] = []
  for (const m of body.matchAll(HUNK)) hunks.push({ search: m[1], replace: m[2] })
  return hunks
}

/** 从整条回答里找出全部改动（给测试和「全部应用」用；渲染时按围栏逐个解析） */
export function parseEdits(markdown: string): FileEdit[] {
  const out: FileEdit[] = []
  for (const m of markdown.matchAll(/```edit:([^\s`]+)[^\n]*\n([\s\S]*?)```/g)) {
    const hunks = parseEditBody(m[2])
    if (hunks.length) out.push({ file: m[1], hunks })
  }
  return out
}

const rtrimLines = (s: string): string => s.split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n')

/** 在 code 里找 search 的唯一位置；先逐字，找不到再忽略行尾空白。找不到或不唯一返回 -1 */
function locate(code: string, search: string): { start: number; end: number } | null {
  const first = code.indexOf(search)
  if (first >= 0 && code.indexOf(search, first + 1) < 0) return { start: first, end: first + search.length }
  if (first >= 0) return null
  // 宽松一档：行尾空白不同也算（AI 常把行尾空格吃掉）；按行对齐后换回原代码里的区间
  const lines = code.split('\n')
  const want = rtrimLines(search).split('\n')
  let hit = -1
  for (let i = 0; i + want.length <= lines.length; i++) {
    if (want.every((w, k) => lines[i + k].replace(/[ \t]+$/, '') === w)) {
      if (hit >= 0) return null
      hit = i
    }
  }
  if (hit < 0) return null
  const start = lines.slice(0, hit).reduce((n, l) => n + l.length + 1, 0)
  const end = start + lines.slice(hit, hit + want.length).join('\n').length
  return { start, end }
}

export type ApplyResult = { ok: true; code: string; firstLine: number } | { ok: false; failedHunk: number }

/** 依次应用全部改动；任何一处对不上就整组不改（不留半改的代码） */
export function applyEdits(code: string, hunks: readonly EditHunk[]): ApplyResult {
  let out = code
  let firstLine = Number.POSITIVE_INFINITY
  for (let i = 0; i < hunks.length; i++) {
    const { search, replace } = hunks[i]
    if (!search) {
      // 空「原」= 文件本来是空的，整体写入
      if (out.trim()) return { ok: false, failedHunk: i }
      out = replace
      firstLine = 1
      continue
    }
    const at = locate(out, search)
    if (!at) return { ok: false, failedHunk: i }
    firstLine = Math.min(firstLine, out.slice(0, at.start).split('\n').length)
    out = out.slice(0, at.start) + replace + out.slice(at.end)
  }
  return { ok: true, code: out, firstLine: Number.isFinite(firstLine) ? firstLine : 1 }
}

/** 改动卡片里显示的行：原文行号（找不到就不标）+ 删 / 加 */
export function hunkLines(code: string, hunk: EditHunk): Array<{ kind: 'del' | 'add'; no: number | null; text: string }> {
  const at = hunk.search ? locate(code, hunk.search) : null
  const startLine = at ? code.slice(0, at.start).split('\n').length : null
  const del = hunk.search ? hunk.search.split('\n') : []
  const add = hunk.replace ? hunk.replace.split('\n') : []
  return [
    ...del.map((text, i) => ({ kind: 'del' as const, no: startLine === null ? null : startLine + i, text })),
    ...add.map((text, i) => ({ kind: 'add' as const, no: startLine === null ? null : startLine + i, text }))
  ]
}
