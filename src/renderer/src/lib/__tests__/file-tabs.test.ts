import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as Vue from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'
import * as projectFiles from '../../../../shared/project-files'
import * as copyMod from '../copy'
import * as tabNavMod from '../tab-nav'
import { maskComments } from '../../../../shared/__tests__/mask-comments'

const COMPONENT_PATH = join(__dirname, '..', '..', 'components', 'domain', 'FileTabs.vue')
const rawSfc = readFileSync(COMPONENT_PATH, 'utf8')

// ── 轻量内存 DOM + Vue createRenderer：在纯 Node Vitest 里真实挂载 FileTabs.vue ──

class FakeNode {
  kind: 'element' | 'text' | 'comment'
  tag: string
  text: string
  props: Record<string, unknown> = {}
  listeners: Record<string, ((...args: unknown[]) => void)[]> = {}
  children: FakeNode[] = []
  parent: FakeNode | null = null
  value = ''
  focused = false
  selected = false

  constructor(kind: 'element' | 'text' | 'comment', tag = '', text = '') {
    this.kind = kind
    this.tag = tag
    this.text = text
  }

  focus(): void {
    this.focused = true
  }

  select(): void {
    this.selected = true
  }

  addEventListener(ev: string, fn: (...args: unknown[]) => void): void {
    const key = ev.toLowerCase()
    ;(this.listeners[key] ??= []).push(fn)
  }

  removeEventListener(ev: string, fn: (...args: unknown[]) => void): void {
    const list = this.listeners[ev.toLowerCase()]
    if (!list) return
    const idx = list.indexOf(fn)
    if (idx >= 0) list.splice(idx, 1)
  }
}

class FakeButtonElement extends FakeNode {}
class FakeInputElement extends FakeNode {}

function makeNode(kind: FakeNode['kind'], tag = '', text = ''): FakeNode {
  if (kind === 'element' && tag === 'button') return new FakeButtonElement(kind, tag, text)
  if (kind === 'element' && tag === 'input') return new FakeInputElement(kind, tag, text)
  return new FakeNode(kind, tag, text)
}

const renderer = Vue.createRenderer<FakeNode, FakeNode>({
  patchProp(el, key, prevValue, nextValue) {
    if (key.startsWith('on') && key.length > 2) {
      const ev = key.slice(2).toLowerCase()
      const list = el.listeners[ev] ?? (el.listeners[ev] = [])
      if (typeof prevValue === 'function') {
        const idx = list.indexOf(prevValue as (...a: unknown[]) => void)
        if (idx >= 0) list.splice(idx, 1)
      }
      if (typeof nextValue === 'function') {
        list.push(nextValue as (...a: unknown[]) => void)
      }
      return
    }
    if (key === 'value') {
      el.value = nextValue == null ? '' : String(nextValue)
    }
    if (nextValue == null || nextValue === false) {
      delete el.props[key]
    } else {
      el.props[key] = nextValue
    }
  },
  insert(child, parent, anchor) {
    if (child.parent) {
      const i = child.parent.children.indexOf(child)
      if (i >= 0) child.parent.children.splice(i, 1)
    }
    child.parent = parent
    const idx = anchor ? parent.children.indexOf(anchor) : -1
    if (idx >= 0) parent.children.splice(idx, 0, child)
    else parent.children.push(child)
  },
  remove(child) {
    if (!child.parent) return
    const i = child.parent.children.indexOf(child)
    if (i >= 0) child.parent.children.splice(i, 1)
    child.parent = null
  },
  createElement: (tag) => makeNode('element', tag),
  createText: (text) => makeNode('text', '', text),
  createComment: (text) => makeNode('comment', '', text),
  setText(node, text) {
    node.text = text
  },
  setElementText(el, text) {
    el.children = text ? [makeNode('text', '', text)] : []
  },
  parentNode: (node) => node.parent,
  nextSibling(node) {
    if (!node.parent) return null
    const i = node.parent.children.indexOf(node)
    return i >= 0 && i + 1 < node.parent.children.length ? node.parent.children[i + 1] : null
  }
})

// MiButton / MiModal 轻桩：忠实透传 props、slots 与事件，避免 Teleport/window 依赖
const MiButtonStub = Vue.defineComponent({
  name: 'MiButton',
  props: {
    variant: { type: String, default: 'secondary' },
    disabled: { type: Boolean, default: false }
  },
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () =>
      Vue.h(
        'button',
        {
          type: 'button',
          class: `mi-btn ${props.variant}`,
          disabled: props.disabled || undefined,
          onClick: (e: unknown) => emit('click', e)
        },
        slots.default?.()
      )
  }
})

const MiModalStub = Vue.defineComponent({
  name: 'MiModal',
  props: {
    visible: { type: Boolean, default: false },
    title: { type: String, default: '' },
    width: { type: Number, default: 480 }
  },
  emits: ['update:visible', 'close'],
  setup(props, { slots }) {
    return () =>
      props.visible
        ? Vue.h('div', { class: 'mi-modal', role: 'dialog', 'aria-label': props.title }, [
            Vue.h('div', { class: 'mi-modal-title' }, props.title),
            Vue.h('div', { class: 'mi-modal-body' }, slots.default?.()),
            Vue.h('div', { class: 'mi-modal-foot' }, slots.footer?.())
          ])
        : null
  }
})

/** 编译 FileTabs.vue 为可在 Node 运行的 Vue 组件对象 */
function loadFileTabsComponent(): Vue.Component {
  const { descriptor } = parse(rawSfc, { filename: 'FileTabs.vue' })
  const compiled = compileScript(descriptor, {
    id: 'file-tabs-test',
    inlineTemplate: true
  })
  const transpiled = ts.transpileModule(compiled.content, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true
    }
  })
  const mod = { exports: {} as Record<string, unknown> }
  const localRequire = (spec: string): unknown => {
    if (spec === 'vue') return Vue
    if (spec.endsWith('shared/project-files')) return projectFiles
    if (spec.endsWith('lib/copy')) return copyMod
    if (spec.endsWith('lib/tab-nav')) return tabNavMod
    if (spec.endsWith('MiButton.vue')) return MiButtonStub
    if (spec.endsWith('MiModal.vue')) return MiModalStub
    throw new Error(`Unexpected import in FileTabs.vue: ${spec}`)
  }
  const fn = new Function(
    'require',
    'module',
    'exports',
    'HTMLButtonElement',
    'HTMLInputElement',
    transpiled.outputText
  )
  fn(localRequire, mod, mod.exports, FakeButtonElement, FakeInputElement)
  return (mod.exports.default ?? mod.exports) as Vue.Component
}

const FileTabs = loadFileTabsComponent()

// ── 树查询与事件驱动辅助 ──

function collectAll(root: FakeNode, pred: (n: FakeNode) => boolean, out: FakeNode[] = []): FakeNode[] {
  if (pred(root)) out.push(root)
  for (const c of root.children) collectAll(c, pred, out)
  return out
}

function hasClass(n: FakeNode, cls: string): boolean {
  const raw = String(n.props.class ?? '')
  return raw.split(/\s+/).includes(cls)
}

function textOf(n: FakeNode): string {
  if (n.kind === 'text') return n.text
  return n.children.map(textOf).join('')
}

function fire(n: FakeNode, ev: string, payload: Record<string, unknown> = {}): void {
  if (ev === 'click' && (n.props.disabled === true || n.props.disabled === '')) return
  const list = n.listeners[ev.toLowerCase()] ?? []
  const eventObj = {
    preventDefault: () => {},
    stopPropagation: () => {},
    target: n,
    ...payload
  }
  for (const fn of list) fn(eventObj)
}

interface MountOptions {
  lang?: 'c' | 'java'
  files: projectFiles.ProjectFile[]
  active: string
  entry: string | null
  errorCounts?: Record<string, number>
  disabled?: boolean
}

function mountTabs(opts: MountOptions) {
  const state = Vue.reactive({
    files: opts.files,
    active: opts.active,
    entry: opts.entry,
    errorCounts: opts.errorCounts ?? {},
    disabled: opts.disabled ?? false
  })
  const emitted: {
    select: string[]
    create: string[]
    rename: [string, string][]
    remove: string[]
  } = { select: [], create: [], rename: [], remove: [] }

  const container = makeNode('element', 'root')
  const app = renderer.createApp({
    render: () =>
      Vue.h(FileTabs, {
        lang: opts.lang ?? 'java',
        files: state.files,
        active: state.active,
        entry: state.entry,
        errorCounts: state.errorCounts,
        disabled: state.disabled,
        onSelect: (name: string) => emitted.select.push(name),
        onCreate: (cls: string) => emitted.create.push(cls),
        onRename: (oldName: string, nextCls: string) => emitted.rename.push([oldName, nextCls]),
        onRemove: (name: string) => emitted.remove.push(name)
      })
  })
  app.mount(container)

  return {
    root: container,
    state,
    emitted,
    unmount: () => app.unmount(),
    findAllByClass: (cls: string) => collectAll(container, (n) => n.kind === 'element' && hasClass(n, cls)),
    findByClass: (cls: string) => collectAll(container, (n) => n.kind === 'element' && hasClass(n, cls))[0] ?? null,
    findByRole: (role: string) => collectAll(container, (n) => n.kind === 'element' && n.props.role === role)
  }
}

const SAMPLE_FILES: projectFiles.ProjectFile[] = [
  { name: 'Main.java', code: 'public class Main { public static void main(String[] args) {} }' },
  { name: 'Student.java', code: 'public class Student {}' },
  { name: 'Course.java', code: 'public class Course {}' }
]

describe('FileTabs 渲染与交互（真实挂载）', () => {
  it('展示分页列表、当前态、入口 ▶、报错红标与删除按钮', () => {
    const w = mountTabs({
      files: SAMPLE_FILES,
      active: 'Student.java',
      entry: 'Main.java',
      errorCounts: { 'Student.java': 2, 'Course.java': 0 }
    })

    const tabs = w.findByRole('tab')
    expect(tabs.length).toBe(3)
    expect(tabs[0].props['aria-selected']).toBeUndefined() // false 属性未写或 false
    expect(tabs[1].props['aria-selected']).toBe(true)

    // ▶ 仅出现在入口 Main.java
    const entries = w.findAllByClass('jft-entry')
    expect(entries.length).toBe(1)
    expect(textOf(tabs[0])).toContain('▶')
    expect(textOf(tabs[1])).not.toContain('▶')

    // 报错红标只对 >0 的文件显示
    const badges = w.findAllByClass('jft-err-badge')
    expect(badges.length).toBe(1)
    expect(textOf(badges[0])).toBe('2')

    // 多于 1 个文件时每个分页都有 ×
    expect(w.findAllByClass('jft-close').length).toBe(3)

    // 点击分页触发 select
    fire(tabs[2], 'click')
    expect(w.emitted.select).toEqual(['Course.java'])
    w.unmount()
  })

  it('只剩一个文件时不显示删除按钮 ×', () => {
    const w = mountTabs({
      files: [SAMPLE_FILES[0]],
      active: 'Main.java',
      entry: 'Main.java'
    })
    expect(w.findAllByClass('jft-close').length).toBe(0)
    w.unmount()
  })

  it('新建文件：合法类名 Enter 触发 create，非法/关键字/重名/超限显示中文提示且不发事件', async () => {
    const w = mountTabs({
      files: SAMPLE_FILES,
      active: 'Main.java',
      entry: 'Main.java'
    })

    // 点「+ 新建文件」出现输入框与提示行
    fire(w.findByClass('jft-add')!, 'click')
    await Vue.nextTick()
    const input = w.findByClass('jft-input')!
    expect(input).toBeTruthy()
    expect(textOf(w.findByClass('jft-ext')!)).toBe('.java')

    const trySubmit = async (val: string) => {
      const inp = w.findByClass('jft-input')!
      inp.value = val
      fire(inp, 'input')
      await Vue.nextTick()
      fire(inp, 'keydown', { key: 'Enter' })
      await Vue.nextTick()
    }

    // 1. 空值
    await trySubmit('   ')
    expect(textOf(w.findByClass('jft-error-banner')!)).toBe(copyMod.FILE_TABS.PROBLEM.empty)
    expect(w.emitted.create).toEqual([])

    // 2. 非法字符 / 数字开头
    await trySubmit('123Bad')
    expect(textOf(w.findByClass('jft-error-banner')!)).toBe(copyMod.FILE_TABS.PROBLEM.invalid)
    expect(w.emitted.create).toEqual([])

    // 3. Java 关键字
    await trySubmit('class')
    expect(textOf(w.findByClass('jft-error-banner')!)).toBe(copyMod.FILE_TABS.PROBLEM.keyword)
    expect(w.emitted.create).toEqual([])

    // 4. 重名（大小写不敏感）
    await trySubmit('student')
    expect(textOf(w.findByClass('jft-error-banner')!)).toBe(copyMod.FILE_TABS.PROBLEM.duplicate)
    expect(w.emitted.create).toEqual([])

    // 5. 合法类名（即使误带 .java 后缀也会规范成纯类名）
    await trySubmit('Teacher.java')
    expect(w.emitted.create).toEqual(['Teacher.java'])
    expect(w.findByClass('jft-input')).toBeNull()

    // 6. 达上限 20 个文件时报错
    w.state.files = Array.from({ length: projectFiles.MAX_PROJECT_FILES }, (_, i) => ({
      name: `File${i}.java`,
      code: ''
    }))
    await Vue.nextTick()
    fire(w.findByClass('jft-add')!, 'click')
    await Vue.nextTick()
    await trySubmit('OneMore')
    expect(textOf(w.findByClass('jft-error-banner')!)).toBe(copyMod.FILE_TABS.PROBLEM['too-many'])
    expect(w.emitted.create).toEqual(['Teacher.java'])

    w.unmount()
  })

  it('新建时 Esc 与失焦均取消且不发事件', async () => {
    const w = mountTabs({
      files: SAMPLE_FILES,
      active: 'Main.java',
      entry: 'Main.java'
    })

    // Esc 取消
    fire(w.findByClass('jft-add')!, 'click')
    await Vue.nextTick()
    const inp1 = w.findByClass('jft-input')!
    inp1.value = 'Draft'
    fire(inp1, 'input')
    fire(inp1, 'keydown', { key: 'Escape' })
    await Vue.nextTick()
    expect(w.findByClass('jft-input')).toBeNull()
    expect(w.emitted.create).toEqual([])

    // 失焦取消
    fire(w.findByClass('jft-add')!, 'click')
    await Vue.nextTick()
    fire(w.findByClass('jft-input')!, 'blur')
    await Vue.nextTick()
    expect(w.findByClass('jft-input')).toBeNull()
    expect(w.emitted.create).toEqual([])
    w.unmount()
  })

  it('C：不写扩展名补 .c，写了 .h 就用 .h 且不再显示灰字', async () => {
    const w = mountTabs({ lang: 'c', files: [{ name: 'main.c', code: '' }], active: 'main.c', entry: null })
    for (const [typed, ext, name] of [['util', '.c', 'util.c'], ['util.h', '', 'util.h']]) {
      fire(w.findByClass('jft-add')!, 'click')
      await Vue.nextTick()
      const input = w.findByClass('jft-input')!
      input.value = typed
      fire(input, 'input', { target: input })
      await Vue.nextTick()
      expect(textOf(w.findByClass('jft-ext')!)).toBe(ext)
      fire(input, 'keydown', { key: 'Enter', preventDefault() {} })
      await Vue.nextTick()
      expect(w.emitted.create.at(-1)).toBe(name)
    }
    w.unmount()
  })

  it('双击分页改名：与自己同名不报错，与其他文件重名报错，新名触发 rename', async () => {
    const w = mountTabs({
      files: SAMPLE_FILES,
      active: 'Student.java',
      entry: 'Main.java'
    })

    // 双击 Student.java
    const studentTab = w.findByRole('tab')[1]
    fire(studentTab, 'dblclick')
    await Vue.nextTick()
    const inp = w.findByClass('jft-input')!
    expect(inp.value).toBe('Student')

    // 改成已存在的 Main → 报重名
    inp.value = 'Main'
    fire(inp, 'input')
    fire(inp, 'keydown', { key: 'Enter' })
    await Vue.nextTick()
    expect(textOf(w.findByClass('jft-error-banner')!)).toBe(copyMod.FILE_TABS.PROBLEM.duplicate)
    expect(w.emitted.rename).toEqual([])

    // 改回自己原名 Student → 通过且不发多余事件，直接退出编辑
    inp.value = 'Student'
    fire(inp, 'input')
    fire(inp, 'keydown', { key: 'Enter' })
    await Vue.nextTick()
    expect(w.findByClass('jft-input')).toBeNull()
    expect(w.emitted.rename).toEqual([])

    // 再次双击改成新名 Learner → 发 rename('Student.java', 'Learner')
    fire(w.findByRole('tab')[1], 'dblclick')
    await Vue.nextTick()
    const inp2 = w.findByClass('jft-input')!
    inp2.value = 'Learner'
    fire(inp2, 'input')
    fire(inp2, 'keydown', { key: 'Enter' })
    await Vue.nextTick()
    expect(w.emitted.rename).toEqual([['Student.java', 'Learner.java']])
    expect(w.findByClass('jft-input')).toBeNull()
    w.unmount()
  })

  it('删除流程：点 × 弹 MiModal 确认框，点「取消」不删，点「删除」才发 remove', async () => {
    const w = mountTabs({
      files: SAMPLE_FILES,
      active: 'Main.java',
      entry: 'Main.java'
    })

    // 点 Course.java 的 ×
    const closeBtns = w.findAllByClass('jft-close')
    fire(closeBtns[2], 'click')
    await Vue.nextTick()

    const dialog = w.findByRole('dialog')[0]
    expect(dialog).toBeTruthy()
    expect(textOf(w.findByClass('mi-modal-title')!)).toBe('删除 Course.java？')
    expect(textOf(w.findByClass('jft-modal-body')!)).toBe(copyMod.FILE_TABS.DELETE_BODY)
    expect(w.emitted.remove).toEqual([])

    // 点「取消」关闭弹窗不发 remove
    const cancelBtn = w.findAllByClass('mi-btn').find((b) => textOf(b) === '取消')!
    fire(cancelBtn, 'click')
    await Vue.nextTick()
    expect(w.findByRole('dialog').length).toBe(0)
    expect(w.emitted.remove).toEqual([])

    // 再次点 × 后点「删除」才发 remove('Course.java')
    fire(w.findAllByClass('jft-close')[2], 'click')
    await Vue.nextTick()
    const confirmBtn = w.findAllByClass('mi-btn').find((b) => textOf(b) === '删除')!
    fire(confirmBtn, 'click')
    await Vue.nextTick()
    expect(w.emitted.remove).toEqual(['Course.java'])
    expect(w.findByRole('dialog').length).toBe(0)
    w.unmount()
  })

  it('disabled 运行中锁住新建/改名/删除，但仍允许切换分页', async () => {
    const w = mountTabs({
      files: SAMPLE_FILES,
      active: 'Main.java',
      entry: 'Main.java',
      disabled: true
    })

    // 切换分页照常可用
    const tabs = w.findByRole('tab')
    fire(tabs[1], 'click')
    expect(w.emitted.select).toEqual(['Student.java'])

    // 双击改名无效
    fire(tabs[1], 'dblclick')
    await Vue.nextTick()
    expect(w.findByClass('jft-input')).toBeNull()

    // 新建按钮与删除按钮禁用，点击无反应
    const addBtn = w.findByClass('jft-add')!
    expect(addBtn.props.disabled).toBe(true)
    fire(addBtn, 'click')
    await Vue.nextTick()
    expect(w.findByClass('jft-input')).toBeNull()

    const closeBtn = w.findAllByClass('jft-close')[0]
    expect(closeBtn.props.disabled).toBe(true)
    fire(closeBtn, 'click')
    await Vue.nextTick()
    expect(w.findByRole('dialog').length).toBe(0)
    w.unmount()
  })

  it('键盘方向键可在分页间导航', () => {
    const w = mountTabs({
      files: SAMPLE_FILES,
      active: 'Main.java',
      entry: 'Main.java'
    })
    const tabs = w.findByRole('tab')
    fire(tabs[0], 'keydown', { key: 'ArrowRight' })
    fire(tabs[0], 'keydown', { key: 'ArrowLeft' })
    expect(w.emitted.select).toEqual(['Student.java', 'Course.java'])
    w.unmount()
  })
})

describe('FileTabs 源码与令牌契约', () => {
  const src = maskComments(rawSfc)

  it('不写死色值，全部走 --mi-* 设计令牌', () => {
    const styleBlock = src.match(/<style[\s\S]*?<\/style>/)?.[0] ?? ''
    const looksLikeColor = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/i
    expect(looksLikeColor.test(styleBlock), '样式里出现写死色值').toBe(false)
  })

  it('具备 tablist / tab / aria-selected 与 MiModal 接入，不碰 store 或 RunnerPanel', () => {
    expect(src).toContain('role="tablist"')
    expect(src).toContain('role="tab"')
    expect(src).toContain(':aria-selected=')
    expect(src).toContain('MiModal')
    expect(src).not.toContain('useRunnerStore')
    expect(src).not.toContain('RunnerPanel')
  })
})
