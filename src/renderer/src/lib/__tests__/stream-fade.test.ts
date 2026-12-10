import { describe, expect, it } from 'vitest'
import { splitMarkdownBlocks, splitRevealPieces, wrapTrailingStreamText } from '../stream-fade'

interface MiniText {
  nodeType: 3
  nodeValue: string
  parentElement: MiniEl | null
}

class MiniClassList {
  private set: Set<string>
  constructor(initial = '') {
    this.set = new Set(initial.split(/\s+/).filter(Boolean))
  }
  contains(cls: string): boolean {
    return this.set.has(cls)
  }
}

class MiniEl {
  nodeType = 1 as const
  tagName: string
  className: string
  classList: MiniClassList
  style: Record<string, string> = {}
  parentElement: MiniEl | null = null
  childNodes: Array<MiniEl | MiniText> = []
  ownerDocument: MiniDoc

  constructor(doc: MiniDoc, tag: string, className = '') {
    this.ownerDocument = doc
    this.tagName = tag.toUpperCase()
    this.className = className
    this.classList = new MiniClassList(className)
  }

  set textContent(v: string) {
    this.childNodes = [{ nodeType: 3, nodeValue: v, parentElement: this }]
  }

  get textContent(): string {
    return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('')
  }

  appendChild<T extends MiniEl | MiniText | MiniFrag>(node: T): T {
    if (node instanceof MiniFrag) {
      for (const child of node.childNodes) this.appendChild(child)
      node.childNodes = []
      return node
    }
    node.parentElement = this
    this.childNodes.push(node)
    return node
  }

  replaceChild(frag: MiniFrag, target: MiniEl | MiniText): void {
    const idx = this.childNodes.indexOf(target)
    if (idx < 0) return
    const items = frag.childNodes
    for (const c of items) c.parentElement = this
    this.childNodes.splice(idx, 1, ...items)
    frag.childNodes = []
  }

  closest(selector: string): MiniEl | null {
    const parts = selector.split(',').map((s) => s.trim())
    let cur: MiniEl | null = this
    while (cur) {
      for (const p of parts) {
        if (p.startsWith('.') && cur.classList.contains(p.slice(1))) return cur
        if (!p.startsWith('.') && cur.tagName.toLowerCase() === p.toLowerCase()) return cur
      }
      cur = cur.parentElement
    }
    return null
  }
}

class MiniFrag {
  childNodes: Array<MiniEl | MiniText> = []
  appendChild(node: MiniEl | MiniText): void {
    this.childNodes.push(node)
  }
}

class MiniDoc {
  createElement(tag: string): MiniEl {
    const el = new MiniEl(this, tag)
    return new Proxy(el, {
      set(target, prop, value) {
        if (prop === 'className') {
          target.className = String(value)
          target.classList = new MiniClassList(target.className)
          return true
        }
        ;(target as unknown as Record<PropertyKey, unknown>)[prop] = value
        return true
      }
    })
  }
  createTextNode(val: string): MiniText {
    return { nodeType: 3, nodeValue: val, parentElement: null }
  }
  createDocumentFragment(): MiniFrag {
    return new MiniFrag()
  }
  createTreeWalker(root: MiniEl): { nextNode: () => MiniText | null } {
    const list: MiniText[] = []
    const walk = (el: MiniEl): void => {
      for (const c of el.childNodes) {
        if (c.nodeType === 3) list.push(c)
        else walk(c)
      }
    }
    walk(root)
    let i = 0
    return { nextNode: () => (i < list.length ? list[i++] : null) }
  }
}

function collectWrappedText(root: MiniEl): string[] {
  const out: string[] = []
  const walk = (el: MiniEl): void => {
    if (el.classList.contains('mi-stream-word')) {
      out.push(el.textContent)
      return
    }
    for (const c of el.childNodes) {
      if (c.nodeType === 1) walk(c)
    }
  }
  walk(root)
  return out
}

describe('stream-fade：AI 流式分段与逐词淡入纯逻辑', () => {
  it('按空行切分独立段落，前序块保持稳定', () => {
    const blocks = splitMarkdownBlocks('第一段说明。\n\n第二段继续解释。\n\n第三段')
    expect(blocks).toEqual(['第一段说明。', '第二段继续解释。', '第三段'])
  })

  it('围栏代码块内的空行不会把代码块切碎', () => {
    const md = '先看代码：\n\n```python\ndef foo():\n\n    return 1\n```\n\n总结一句'
    const blocks = splitMarkdownBlocks(md)
    expect(blocks).toEqual([
      '先看代码：',
      '```python\ndef foo():\n\n    return 1\n```',
      '总结一句'
    ])
  })

  it('未闭合的代码块保留为最后一块，不提前拆裂', () => {
    const md = '说明\n\n```c\nint a = 1;\n\nint b = 2;'
    const blocks = splitMarkdownBlocks(md)
    expect(blocks).toEqual(['说明', '```c\nint a = 1;\n\nint b = 2;'])
  })

  it('splitRevealPieces：中英文按词/短语切片且长文本封顶 16 片', () => {
    expect(splitRevealPieces('hello world')).toEqual(['hello ', 'world'])
    expect(splitRevealPieces('变量就是内存盒子')).toEqual(['变量就', '是内存', '盒子'])
    const longPieces = splitRevealPieces('测试一段非常非常长的一次性到达的文字内容'.repeat(10))
    expect(longPieces.length).toBeLessThanOrEqual(16)
    expect(longPieces.join('')).toBe('测试一段非常非常长的一次性到达的文字内容'.repeat(10))
  })

  it('wrapTrailingStreamText：不重播已显示的字，仅包裹新增尾部字符', () => {
    const doc = new MiniDoc()
    const root1 = new MiniEl(doc, 'div')
    const p1 = new MiniEl(doc, 'p')
    p1.textContent = '你好世界'
    root1.appendChild(p1)

    const settled1 = wrapTrailingStreamText(root1 as unknown as HTMLElement, 0)
    expect(settled1).toBe(4)
    expect(collectWrappedText(root1).join('')).toBe('你好世界')

    // 模拟下一次流式重绘（v-html 整块替换），仅新增尾部「继续输出」应被包裹
    const root2 = new MiniEl(doc, 'div')
    const p2 = new MiniEl(doc, 'p')
    p2.textContent = '你好世界继续输出'
    root2.appendChild(p2)

    const settled2 = wrapTrailingStreamText(root2 as unknown as HTMLElement, settled1)
    expect(settled2).toBe(8)
    expect(collectWrappedText(root2).join('')).toBe('继续输出')
    expect(p2.childNodes[0]).toMatchObject({ nodeType: 3, nodeValue: '你好世界' })
  })

  it('wrapTrailingStreamText：跳过 .code-actions 与 button 内文字，只包裹代码正文新增部分', () => {
    const doc = new MiniDoc()
    const makeBlock = (codeText: string): { root: MiniEl; actions: MiniEl; btn: MiniEl; code: MiniEl } => {
      const root = new MiniEl(doc, 'div', 'code-block')
      const actions = new MiniEl(doc, 'div', 'code-actions')
      const lang = new MiniEl(doc, 'span', 'code-lang')
      lang.textContent = 'python'
      const insertBtn = new MiniEl(doc, 'button', 'code-copy code-insert')
      insertBtn.textContent = '放入代码框'
      actions.appendChild(lang)
      actions.appendChild(insertBtn)
      const standaloneBtn = new MiniEl(doc, 'button')
      standaloneBtn.textContent = '独立按钮'
      const pre = new MiniEl(doc, 'pre')
      const code = new MiniEl(doc, 'code')
      code.textContent = codeText
      pre.appendChild(code)
      root.appendChild(actions)
      root.appendChild(standaloneBtn)
      root.appendChild(pre)
      return { root, actions, btn: standaloneBtn, code }
    }

    const step1 = makeBlock('print(1)')
    const settled1 = wrapTrailingStreamText(step1.root as unknown as HTMLElement, 0)
    expect(settled1).toBe('print(1)'.length)
    expect(collectWrappedText(step1.actions)).toEqual([])
    expect(collectWrappedText(step1.btn)).toEqual([])
    expect(collectWrappedText(step1.code).join('')).toBe('print(1)')

    const step2 = makeBlock('print(1)\nprint(2)')
    const settled2 = wrapTrailingStreamText(step2.root as unknown as HTMLElement, settled1)
    expect(settled2).toBe('print(1)\nprint(2)'.length)
    expect(collectWrappedText(step2.actions)).toEqual([])
    expect(collectWrappedText(step2.btn)).toEqual([])
    expect(collectWrappedText(step2.code).join('')).toBe('\nprint(2)')
  })
})
