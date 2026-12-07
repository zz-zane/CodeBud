/**
 * 教材检索（docs/44 §1.3）：提问时从学员导入的教材里挑最相关的几段一起发给 AI。纯本地关键词打分，不联网。
 * shortcut: 只按字面词频打分（中文按两字词、英文按单词），不懂同义词；教材多了、要更准时换 BM25 / 向量检索。
 */
import { STUDY_TEXT } from '../../shared/study-copy'

export interface MaterialPassage {
  materialId: string
  name: string
  /** 第几段（从 1 起），给 AI 标出处用 */
  part: number
  text: string
}

const PASSAGE_CHARS = 800

/** 按段落切成约 800 字一段；超长段落硬切 */
export function splitPassages(text: string): string[] {
  const out: string[] = []
  let cur = ''
  for (const para of text.split(/\n\s*\n/)) {
    const p = para.trim()
    if (!p) continue
    if (cur && cur.length + p.length > PASSAGE_CHARS) { out.push(cur); cur = '' }
    if (p.length > PASSAGE_CHARS) {
      for (let i = 0; i < p.length; i += PASSAGE_CHARS) out.push(p.slice(i, i + PASSAGE_CHARS))
      continue
    }
    cur = cur ? `${cur}\n\n${p}` : p
  }
  if (cur) out.push(cur)
  return out
}

/** 问题里的检索词：中文连续两字、英文 / 数字单词（≥2 个字符），去重 */
export function queryTerms(query: string): string[] {
  const terms = new Set<string>()
  for (const word of query.toLowerCase().match(/[a-z_][a-z0-9_]+/g) ?? []) terms.add(word)
  for (const run of query.match(/\p{Script=Han}+/gu) ?? []) {
    for (let i = 0; i + 2 <= run.length; i++) terms.add(run.slice(i, i + 2))
  }
  return [...terms]
}

function score(passage: string, terms: string[], minHits: number): number {
  const lower = passage.toLowerCase()
  let distinct = 0
  let s = 0
  for (const t of terms) {
    let n = 0
    for (let i = lower.indexOf(t); i >= 0 && n < 5; i = lower.indexOf(t, i + t.length)) n++
    // 命中的词越多越好；同一个词重复出现边际递减
    if (n) {
      distinct++
      s += 1 + Math.log2(n)
    }
  }
  return distinct >= minHits ? s : 0
}

const passagesByBook = new WeakMap<{ text: string }, { source: string; passages: string[] }>()

/**
 * 挑最相关的 `limit` 段。`minHits`：至少命中这么多个不同的词才算相关（自动检索时防止乱塞无关段落；
 * 学员手动附上的教材传 1）。
 */
export function searchPassages(
  materials: readonly { id: string; name: string; text: string }[],
  query: string,
  limit: number,
  minHits = 2
): MaterialPassage[] {
  const terms = queryTerms(query)
  if (!terms.length) return []
  const hits: { p: MaterialPassage; s: number }[] = []
  for (const m of materials) {
    let cached = passagesByBook.get(m)
    if (!cached || cached.source !== m.text) {
      cached = { source: m.text, passages: splitPassages(m.text) }
      passagesByBook.set(m, cached)
    }
    cached.passages.forEach((text, i) => {
      const s = score(text, terms, minHits)
      if (s > 0) hits.push({ p: { materialId: m.id, name: m.name, part: i + 1, text }, s })
    })
  }
  return hits.sort((a, b) => b.s - a.s).slice(0, limit).map((h) => h.p)
}

/** 拼进提问的教材段落（按不可信数据给，和课程原文 references 同一种写法） */
export function materialPrompt(passages: readonly MaterialPassage[]): string {
  if (!passages.length) return ''
  return `\n${STUDY_TEXT.MATERIAL_CONTEXT_INTRO}\n${JSON.stringify(passages.map((p) => ({ book: p.name, part: p.part, text: p.text })))}`
}
