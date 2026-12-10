/**
 * AI 流式输出分段与增量淡入辅助（H 项）：
 * - splitMarkdownBlocks：按顶层空行切块（尊重 ``` 围栏代码块，不把代码块从中间切开），
 *   让已完成的前序块保持稳定不重播，长回答只需处理最后一个活跃块。
 * - splitRevealPieces：把新增的尾部文本按词/短语拆成小片，每片单独套 `.mi-stream-word`
 *   实现 blur(6px)→0 + opacity 0→1 的逐词柔显。
 */

/** 把 Markdown 拆成顶层稳定块列表；保持围栏代码块完整不切碎 */
export function splitMarkdownBlocks(raw: string): string[] {
  if (!raw) return []
  const lines = raw.split('\n')
  const blocks: string[] = []
  let buf: string[] = []
  let inFence = false
  let fenceChar = ''

  for (const line of lines) {
    const trimmed = line.trimStart()
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fenceMatch) {
      const ch = fenceMatch[1][0]
      if (!inFence) {
        inFence = true
        fenceChar = ch
      } else if (ch === fenceChar && trimmed.slice(fenceMatch[1].length).trim() === '') {
        inFence = false
        fenceChar = ''
      }
      buf.push(line)
      continue
    }

    if (!inFence && line.trim() === '') {
      if (buf.length > 0) {
        blocks.push(buf.join('\n'))
        buf = []
      }
      continue
    }

    buf.push(line)
  }

  if (buf.length > 0) blocks.push(buf.join('\n'))
  return blocks
}

/**
 * 把一次新到达的文字切成适合逐词淡入的片段（英文按词+空格，中文按 2–3 字一组）。
 * 封顶最多 16 片，防止一次性粘贴大段时生成过多 span。
 */
export function splitRevealPieces(text: string): string[] {
  if (!text) return []
  const raw = text.match(/[\u4e00-\u9fff]{1,3}|[A-Za-z0-9_]+\s*|\s+|./g) ?? [text]
  if (raw.length <= 16) return raw
  const groupSize = Math.ceil(raw.length / 16)
  const merged: string[] = []
  for (let i = 0; i < raw.length; i += groupSize) {
    merged.push(raw.slice(i, i + groupSize).join(''))
  }
  return merged
}

const SHOW_TEXT_FILTER = typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4

/** 跳过交互按钮与代码块头部操作条，避免把「复制 / 放入代码框」等控件文字包进流式淡入 */
function isSkippedStreamContainer(el: Element | null): boolean {
  return Boolean(el && typeof el.closest === 'function' && el.closest('button, .code-actions'))
}

/**
 * 在已渲染的活跃块 DOM 内，跳过前 `settledLen` 个已显示的可见字符，
 * 只把新增尾部字符包裹成 `<span class="mi-stream-word">`（不破坏已有节点，不重播旧文字）。
 * 返回当前总可见字符数，供下一次增量调用作为新的 `settledLen`。
 */
export function wrapTrailingStreamText(root: HTMLElement, settledLen: number): number {
  const doc = root.ownerDocument
  const walker = doc.createTreeWalker(root, SHOW_TEXT_FILTER)
  const textNodes: Text[] = []
  let cur: Node | null
  while ((cur = walker.nextNode()) !== null) {
    if (!cur.nodeValue || cur.nodeValue.length === 0) continue
    if (isSkippedStreamContainer((cur as Text).parentElement)) continue
    textNodes.push(cur as Text)
  }

  let seen = 0
  let pieceIndex = 0
  for (const node of textNodes) {
    const val = node.nodeValue ?? ''
    const start = seen
    const end = seen + val.length
    seen = end
    if (end <= settledLen) continue

    const parent = node.parentElement
    if (!parent || parent.classList.contains('mi-stream-word')) continue

    const keepLen = Math.max(0, settledLen - start)
    const frag = doc.createDocumentFragment()
    if (keepLen > 0) {
      frag.appendChild(doc.createTextNode(val.slice(0, keepLen)))
    }
    const added = val.slice(keepLen)
    for (const piece of splitRevealPieces(added)) {
      const span = doc.createElement('span')
      span.className = 'mi-stream-word'
      // 同一批到达的多个词错开 18ms（封顶 120ms），形成柔和的逐词浮现节奏
      const delay = Math.min(120, pieceIndex * 18)
      if (delay > 0) span.style.animationDelay = `${delay}ms`
      span.textContent = piece
      frag.appendChild(span)
      pieceIndex++
    }
    parent.replaceChild(frag, node)
  }

  return seen
}
