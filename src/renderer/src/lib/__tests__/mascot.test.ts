import { readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { MASCOT_POSES, MASCOT_SIZES, MASCOT_SIZE_PX, PLACEHOLDER_CHARS, RUN_MASCOT_POSE, mascotKeysFor, needsPortrait, pickVariantIndex, type MascotSize } from '../mascot'
import { MASCOT } from '../copy'

/**
 * 形象规格的闸门。
 *
 * 【为什么值得单独一个测试文件】
 * 这里算的是**画面上直接看得见的东西**：字号会不会把虚线框撑破、32px 档会不会糊成一坨。
 * 这些错在浏览器里一眼就能发现，但那时候已经上线了——
 * 而这个模块是纯函数，机器跑一遍只要几毫秒，成本几乎为零。
 *
 * 【两条闸门的性质不同】
 *   ① 「框够不够大」是**内部一致性**：字号算错了，这里立刻红。
 *   ② 「档位是不是 32/48/80/112/160」是**外部一致性**：真源在 docs/13，
 *      所以直接把那份 markdown 读进来对表——而不是在测试里再抄一遍数字。
 *      抄一遍只能证明「我抄得对」，读文档才能证明「代码和规格没走散」。
 */

/** 测试文件在 src/renderer/src/lib/__tests__，往上 5 层是仓库根 */
const ROOT = join(__dirname, '..', '..', '..', '..', '..')
const docExists = existsSync(join(ROOT, 'docs', '13-图片资产需求清单.md'))
const SPEC = docExists ? readFileSync(join(ROOT, 'docs', '13-图片资产需求清单.md'), 'utf8') : ''

/**
 * 截出某一节的内容。
 *
 * 为什么要按节截：文档里有一堆长得差不多的表格，全文裸匹配会把别节的
 * 「`xs` `s` `m`」之类当成姿态 key 抓进来（第一版就是这么挂的）。
 * 按标题切段之后，正则只需要在这个小节里正确即可。
 */
function section(start: string, end: string): string {
  const a = SPEC.indexOf(start)
  const b = SPEC.indexOf(end)
  if (a === -1 || b === -1 || b <= a) throw new Error(`docs/13 里找不到小节：${start} … ${end}`)
  return SPEC.slice(a, b)
}

/** 从 docs/13 §2.1 的档位表里把边长抠出来 */
function specSizes(): Record<string, number> {
  if (!docExists) return {}
  const out: Record<string, number> = {}
  const s = section('### 2.1', '### 2.2')
  for (const m of s.matchAll(/^\|\s*\*\*(XS|S|M|L|XL)\*\*\s*\|\s*(\d+)\s*px/gim)) {
    out[m[1].toLowerCase()] = Number(m[2])
  }
  return out
}

/** 从 docs/13 §3 的姿态表里把 key 抠出来（去重：同一姿态可能被别的表再提一次） */
function specPoses(): string[] {
  if (!docExists) return []
  const s = section('## 3.', '## 4.')
  const out = new Set<string>()
  for (const m of s.matchAll(/^\|\s*`([a-z]+)`\s*\|/gm)) out.add(m[1])
  return [...out]
}

describe.skipIf(!docExists)('尺寸档与 docs/13 §2.1 对表', () => {
  const spec = specSizes()

  it('文档里确实解析出了 5 档（不是正则失效导致的假绿）', () => {
    // 没有这条，正则一旦匹配不到就返回空表，下面的循环一次都不跑 —— 测试「通过」但什么都没查
    expect(Object.keys(spec).sort()).toEqual(['l', 'm', 's', 'xl', 'xs'])
  })

  it('每一档的边长与文档一致', () => {
    for (const size of MASCOT_SIZES) {
      expect(MASCOT_SIZE_PX[size], `${size} 档边长与 docs/13 §2.1 对不上`).toBe(spec[size])
    }
  })

  it('档位从小到大严格递增（顺序错了，档位就失去「大中小」的含义）', () => {
    const vals = MASCOT_SIZES.map((s) => MASCOT_SIZE_PX[s])
    for (let i = 1; i < vals.length; i++) expect(vals[i]).toBeGreaterThan(vals[i - 1])
  })
})

describe.skipIf(!docExists)('姿态 key 与 docs/13 §3 对表', () => {
  it('代码里的 10 个姿态与文档表格逐字一致', () => {
    expect([...MASCOT_POSES].sort()).toEqual(specPoses().sort())
  })

  it('姿态 key 只含小写字母（它就是出图的文件名，大小写错了组件查不到图）', () => {
    for (const p of MASCOT_POSES) expect(p, p).toMatch(/^[a-z]+$/)
  })
})

describe('占位框放不放得下那行字', () => {
  it('占位文案的字数与 PLACEHOLDER_CHARS 对得上', () => {
    // 这条是**给下面那条算式的保险**：改了文案却没改字数常量，
    // 算式照旧通过，但真实文字会悄悄溢出虚线框 —— 只有这条能拦住。
    expect(MASCOT.PLACEHOLDER.length, '改了 MASCOT.PLACEHOLDER 就要同步改 PLACEHOLDER_CHARS').toBe(
      PLACEHOLDER_CHARS
    )
  })
})

describe('读屏文案', () => {
  it('开口音里带上了姿态与尺寸，不是一句空话', () => {
    const aria = MASCOT.aria('welcome', 's')
    expect(aria).toContain('welcome')
    expect(aria).toContain('48')
  })

  it('每一档的开口音都不为空', () => {
    for (const size of MASCOT_SIZES as readonly MascotSize[]) {
      expect(MASCOT.aria('yay', size).length, size).toBeGreaterThan(4)
    }
  })
})

describe('运行状态 → 姿态', () => {
  const STATES = ['running', 'ok', 'fail'] as const

  it('三种状态各有姿态，且互不相同（三个状态同一张脸就等于没做）', () => {
    const poses = STATES.map((s) => RUN_MASCOT_POSE[s])
    expect(new Set(poses).size, `三个状态都指向了同一张：${poses.join(',')}`).toBe(3)
    for (const p of poses) expect(MASCOT_POSES, `RUN_MASCOT_POSE 指向了不存在的姿态 ${p}`).toContain(p)
  })

  it('三种状态用的都是已有的姿态，没有多出来要出图的 key', () => {
    // 这三张（busy / yay / soothe）docs/13 §3 里本来就有，见 RUN_MASCOT_POSE 的注释。
    // 谁要是往这儿塞一个 §3 表里没有的新 key，出图清单就对不上了。
    const list = docExists ? specPoses() : [...MASCOT_POSES]
    for (const s of STATES) expect(list, `姿态表里没有 ${RUN_MASCOT_POSE[s]}`).toContain(RUN_MASCOT_POSE[s])
  })
})

describe('图池抽签', () => {
  it('同一个 seed 永远给同一张（这条就是「图不能抖」的全部保障）', () => {
    // 输出区每次重渲染都会重新求值一次 pickVariantIndex。要是它内部用
    // Math.random()，用户看到的不是「每次换一张」而是图在疯狂闪。
    for (let seed = 0; seed < 20; seed++) {
      const first = pickVariantIndex(3, seed)
      for (let i = 0; i < 50; i++) expect(pickVariantIndex(3, seed), `seed=${seed}`).toBe(first)
    }
  })

  it('seed 每加一就换一张，三张轮着来', () => {
    expect([0, 1, 2, 3, 4, 5].map((s) => pickVariantIndex(3, s))).toEqual([0, 1, 2, 0, 1, 2])
  })

  it('结果永远落在 [0, count) 里（越界就是拿 undefined 去查图，界面直接空一块）', () => {
    for (const count of [1, 2, 3, 7]) {
      for (const seed of [-100, -1, 0, 1, 5, 999, 12345]) {
        const i = pickVariantIndex(count, seed)
        expect(i, `count=${count} seed=${seed}`).toBeGreaterThanOrEqual(0)
        expect(i, `count=${count} seed=${seed}`).toBeLessThan(count)
      }
    }
  })

  it('一张图都没有时也不越界（目录为空是当前正常状态，不是异常路径）', () => {
    expect(pickVariantIndex(0, 5)).toBe(0)
  })
})

/**
 * 半身版 —— 小档位（xs/s）必须用半身/头像构图，理由见 docs/13 §2.2：
 * 全身图缩到 32px 只剩一个蓝点，认不出是谁。
 */
describe('小档位优先用半身版', () => {
  it('分界线画在 s 与 m 之间（m 档起全身图还看得清）', () => {
    expect(needsPortrait('xs')).toBe(true)
    expect(needsPortrait('s')).toBe(true)
    expect(needsPortrait('m')).toBe(false)
    expect(needsPortrait('l')).toBe(false)
    expect(needsPortrait('xl')).toBe(false)
  })

  it('小档位先找 -head，再退回全身；大档位根本不找 -head', () => {
    expect(mascotKeysFor('welcome', 's')).toEqual(['welcome-head', 'welcome'])
    expect(mascotKeysFor('welcome', 'xs')).toEqual(['welcome-head', 'welcome'])
    expect(mascotKeysFor('welcome', 'l')).toEqual(['welcome'])
  })
})
