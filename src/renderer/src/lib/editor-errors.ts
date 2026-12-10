/**
 * 编辑器里的报错标记（docs/42 §2、docs/43 J2）：报错行浅红底 + 左侧红条、行号红色、
 * 有列就在那个词下面画波浪线、行尾一句错误摘要。第一处颜色最深。
 *
 * 标记跟着文档走（mapping）：用户改了那一行，那一行的标记就撤掉；整体重设靠 `setErrorMarks`
 * （再次运行 / 新结果时由外面推进来，空数组 = 清除）。
 */
import { RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, WidgetType, gutterLineClass, type DecorationSet } from '@codemirror/view'
import type { ErrorMark } from './run-diagnosis'

export const setErrorMarks = StateEffect.define<readonly ErrorMark[]>()

class ErrorTag extends WidgetType {
  constructor(readonly text: string) { super() }
  eq(other: ErrorTag): boolean { return other.text === this.text }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-error-tag'
    el.textContent = this.text
    el.title = this.text
    return el
  }
  ignoreEvent(): boolean { return true }
}

const LINE_PRIMARY = Decoration.line({ class: 'cm-error-line cm-error-line-primary' })
const LINE_OTHER = Decoration.line({ class: 'cm-error-line' })
const UNDER = Decoration.mark({ class: 'cm-error-under' })

function build(state: EditorState, marks: readonly ErrorMark[]): DecorationSet {
  const ranges: { from: number; to: number; deco: Decoration }[] = []
  marks.forEach((m, i) => {
    if (!Number.isInteger(m.line) || m.line < 1 || m.line > state.doc.lines) return
    const line = state.doc.line(m.line)
    ranges.push({ from: line.from, to: line.from, deco: i === 0 ? LINE_PRIMARY : LINE_OTHER })
    if (m.col && m.col >= 1 && m.col <= line.length) {
      // 从那一列起到这个词结束（至少一个字符）
      const from = line.from + m.col - 1
      const rest = line.text.slice(m.col - 1)
      const len = Math.max(1, /^[\w$]+/.exec(rest)?.[0].length ?? 1)
      ranges.push({ from, to: Math.min(line.to, from + len), deco: UNDER })
    }
    if (m.message) ranges.push({ from: line.to, to: line.to, deco: Decoration.widget({ widget: new ErrorTag(m.message), side: 1 }) })
  })
  ranges.sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide)
  return Decoration.set(ranges.map((r) => r.deco.range(r.from, r.to)), true)
}

const errorField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes)
    if (tr.docChanged && deco.size > 0) {
      // 改到的行：那一行的标记撤掉（报错多半已经被改掉了，留着红底只会误导）
      const touched: [number, number][] = []
      tr.changes.iterChangedRanges((_fa, _ta, fromB, toB) => {
        touched.push([tr.state.doc.lineAt(fromB).from, tr.state.doc.lineAt(toB).to])
      })
      deco = deco.update({ filter: (from, to) => !touched.some(([a, b]) => from <= b && to >= a) })
    }
    for (const e of tr.effects) if (e.is(setErrorMarks)) deco = build(tr.state, e.value)
    return deco
  },
  provide: (f) => EditorView.decorations.from(f)
})

const gutterMark = new (class extends GutterMarker { elementClass = 'cm-error-gutter' })()

const errorGutter = gutterLineClass.compute([errorField], (state) => {
  const b = new RangeSetBuilder<GutterMarker>()
  let last = -1
  state.field(errorField).between(0, state.doc.length, (from, _to, value) => {
    const cls = (value.spec as { class?: string }).class ?? ''
    if (cls.includes('cm-error-line') && from !== last) { b.add(from, from, gutterMark); last = from }
  })
  return b.finish()
})

const errorTheme = EditorView.baseTheme({
  '.cm-error-line': {
    backgroundColor: 'color-mix(in srgb, var(--mi-error-fill) 70%, transparent)',
    boxShadow: 'inset 3px 0 0 color-mix(in srgb, var(--mi-error-deep) 55%, transparent)',
    animation: 'mi-err-line-in 200ms var(--mi-ease-out) both'
  },
  '.cm-error-line-primary': {
    backgroundColor: 'var(--mi-error-fill)',
    boxShadow: 'inset 3px 0 0 var(--mi-error-deep)'
  },
  '.cm-gutterElement.cm-error-gutter': {
    color: 'var(--mi-error-deep)',
    fontWeight: '600',
    animation: 'mi-gutter-nudge 260ms var(--mi-ease-out)'
  },
  '.cm-error-under': { textDecoration: 'underline wavy var(--mi-error-deep)', textUnderlineOffset: '3px' },
  '.cm-error-tag': {
    display: 'inline-block',
    marginLeft: '12px',
    padding: '0 8px',
    borderRadius: '6px',
    background: 'color-mix(in srgb, var(--mi-error-deep) 12%, var(--mi-card))',
    color: 'var(--mi-error-deep)',
    fontFamily: 'var(--mi-font-family)',
    fontSize: '12px',
    lineHeight: '1.6',
    whiteSpace: 'nowrap',
    verticalAlign: 'middle',
    maxWidth: '60ch',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    animation: 'mi-tag-pop 180ms var(--mi-ease-out) both'
  }
})

/** 编辑器里**当前还在**的报错行（跟着改动移动、改掉的已移除），按行号升序 */
export function currentErrorLines(state: EditorState): number[] {
  const lines: number[] = []
  state.field(errorField).between(0, state.doc.length, (from, _to, value) => {
    const cls = (value.spec as { class?: string }).class ?? ''
    if (!cls.includes('cm-error-line')) return
    const n = state.doc.lineAt(from).number
    if (!lines.includes(n)) lines.push(n)
  })
  return lines.sort((a, b) => a - b)
}

/** 报错标记有变化（新一组 / 跟着改动移动 / 改掉一处）时回调当前的报错行 */
export function onErrorLinesChange(cb: (lines: number[]) => void): Extension {
  return EditorView.updateListener.of((u) => {
    if (u.startState.field(errorField) !== u.state.field(errorField)) cb(currentErrorLines(u.state))
  })
}

export function errorMarksExtension(): Extension {
  return [errorField, errorGutter, errorTheme]
}

/** 推一组新标记进去（空 = 清除）；`reveal` 为真时把第一处滚到视野中间 */
export function errorMarksEffects(state: EditorState, marks: readonly ErrorMark[], reveal: boolean): StateEffect<unknown>[] {
  const effects: StateEffect<unknown>[] = [setErrorMarks.of(marks)]
  const first = marks.find((m) => Number.isInteger(m.line) && m.line >= 1 && m.line <= state.doc.lines)
  if (reveal && first) effects.push(EditorView.scrollIntoView(state.doc.line(first.line).from, { y: 'center' }))
  return effects
}
