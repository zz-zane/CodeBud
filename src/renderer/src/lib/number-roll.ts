/**
 * MiNumberRoll 纯逻辑：把任意数字或带数字的短文本（如「共 42 题」「第 2 / 5 题」）
 * 拆成静态文本段与按个位右对齐的数字位，确保只有真正发生变化的数字位触发滚动。
 */

export interface NumberRollDigit {
  /** 按「第几组数字 + 右起位权（0=个位, 1=十位...）」生成，位数增减时低位 key 保持不变 */
  key: string
  char: string
  place: number
}

export type NumberRollToken =
  | { kind: 'text'; key: string; text: string }
  | { kind: 'group'; key: string; raw: string; digits: NumberRollDigit[] }

export interface DigitDiff {
  key: string
  place: number
  prev: string | null
  next: string
  changed: boolean
  entered: boolean
}

export interface GroupDiff {
  groupIndex: number
  direction: 'up' | 'down' | 'none'
  digits: DigitDiff[]
  removedPlaces: number[]
}

/** 把字符串或数字拆成静态段与连续数字组（数字组按个位右对齐编号） */
export function tokenizeNumberRoll(value: number | string): NumberRollToken[] {
  const str = String(value)
  if (!str) return []
  const tokens: NumberRollToken[] = []
  const re = /\d+/g
  let last = 0
  let groupIdx = 0
  let textIdx = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(str)) !== null) {
    if (m.index > last) {
      tokens.push({ kind: 'text', key: `t${textIdx++}`, text: str.slice(last, m.index) })
    }
    const raw = m[0]
    const len = raw.length
    const gKey = `g${groupIdx++}`
    const digits: NumberRollDigit[] = []
    for (let i = 0; i < len; i++) {
      const place = len - 1 - i
      digits.push({ key: `${gKey}-p${place}`, char: raw[i], place })
    }
    tokens.push({ kind: 'group', key: gKey, raw, digits })
    last = m.index + len
  }
  if (last < str.length) {
    tokens.push({ kind: 'text', key: `t${textIdx++}`, text: str.slice(last) })
  }
  return tokens
}

/** 比较两次取值，算出每组数字的方向、哪些位变了、哪些位新增或减少 */
export function diffNumberRoll(prev: number | string, next: number | string): GroupDiff[] {
  const prevGroups = tokenizeNumberRoll(prev).filter((t): t is Extract<NumberRollToken, { kind: 'group' }> => t.kind === 'group')
  const nextGroups = tokenizeNumberRoll(next).filter((t): t is Extract<NumberRollToken, { kind: 'group' }> => t.kind === 'group')

  return nextGroups.map((ng, gi) => {
    const pg = prevGroups[gi]
    const prevByPlace = new Map<number, string>()
    if (pg) {
      for (const d of pg.digits) prevByPlace.set(d.place, d.char)
    }

    let direction: 'up' | 'down' | 'none' = 'none'
    if (pg && pg.raw !== ng.raw) {
      const a = Number(pg.raw)
      const b = Number(ng.raw)
      direction = Number.isFinite(a) && Number.isFinite(b) && b < a ? 'down' : 'up'
    } else if (!pg) {
      direction = 'up'
    }

    const nextPlaces = new Set<number>()
    const digits: DigitDiff[] = ng.digits.map((d) => {
      nextPlaces.add(d.place)
      const oldChar = prevByPlace.get(d.place) ?? null
      return {
        key: d.key,
        place: d.place,
        prev: oldChar,
        next: d.char,
        changed: oldChar !== null && oldChar !== d.char,
        entered: oldChar === null && pg !== undefined
      }
    })

    const removedPlaces: number[] = []
    if (pg) {
      for (const d of pg.digits) {
        if (!nextPlaces.has(d.place)) removedPlaces.push(d.place)
      }
    }

    return { groupIndex: gi, direction, digits, removedPlaces }
  })
}

/** 检测系统是否开启了减弱动效（node 环境兜底返回 false） */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
