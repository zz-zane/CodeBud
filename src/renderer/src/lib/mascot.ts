/**
 * 大肥鱼形象：尺寸族与姿态定义。
 *
 * 【为什么单独一个文件而不是写在 .vue 里】
 * 这里全是「算出来的数」——字号会不会溢出、哪一档放得下文字。
 * 放进 .vue 就一条都测不了（vitest 跑在 node 环境，没有 DOM 也没有渲染器），
 * 而算错的后果是**界面上直接看得见**：文字撑破虚线框、或者小档位上糊成一坨。
 * 所以纯计算的部分全在这里，组件只负责把它渲染出来。
 *
 * 本文件**一个字的中文都不写**（注释除外）：面向用户的话全在 copy.ts 的 MASCOT 段，
 * 想改说法去那儿改。`copy.test.ts` 会扫渲染层所有 .ts/.vue 里的中文字面量，
 * 在这儿写一句人话就会让单测变红。
 *
 * 规格真源见 docs/13-图片资产需求清单.md，本文件的取值必须与之一致。
 */

/** 姿态 key —— 出图时的文件名就是 `<pose>_01.png`，也是 docs/13 §3 那张表的左列 */
export const MASCOT_POSES = [
  'welcome', // 好奇打招呼：首次启动欢迎卡、侧栏 Logo
  'expect', // 期待、指着前方：空状态「你的第一课在这里」
  'proud', // 骄傲、拍肚皮：错题本清空（是成就，不是缺憾）
  'think', // 歪头思考：搜索无结果、课文不存在
  'yay', // 小庆祝、比心：答对
  'soothe', // 温柔不责备：答错、运行报错（共用，目标是同一件事——降低焦虑）
  'milestone', // 狂喜、鲸跃：人生第一次跑通代码
  'busy', // 忙碌、深潜：加载等待、环境检测中
  'remind', // 提醒但不催、叼本子：复习到期
  'guide' // 当向导、指路扛工具箱：环境安装引导
] as const

export type MascotPose = (typeof MASCOT_POSES)[number]

export const MASCOT_SIZES = ['xs', 's', 'm', 'l', 'xl'] as const

export type MascotSize = (typeof MASCOT_SIZES)[number]

/**
 * 五档边长（px）。
 *
 * 【为什么是固定档位而不是每个调用点各传一个数】
 * 尺寸要拿来跟 LoRA 出图的规格比对——档位固定了，「这个位置要多大」才有唯一答案，
 * 出图时不用猜。各写各的数，迟早出现 76 / 80 / 84 三个几乎一样却互不相干的尺寸。
 */
export const MASCOT_SIZE_PX: Record<MascotSize, number> = {
  xs: 32,
  s: 48,
  m: 80,
  l: 112,
  xl: 160
}

/** 占位文字「大肥鱼待替换」的字数，同样是给上面那个计算用的 */
export const PLACEHOLDER_CHARS = 6

// ──────────────────────────────────────────────────────────── 情绪

/**
 * 占位框的色调语义。
 *
 * 【为什么是「语义」而不是直接给色值】
 * 色值属于设计令牌，住在 tokens.css 里；写进 .ts 就等于开了第二个配色真源，
 * 改主题时必然漏掉一处。这里只回答「这张图属于哪一类情绪」，
 * 具体画成什么颜色由样式表按这个 class 决定。
 * 附带好处：色调是纯数据，可以单测；色值没法测。
 */
export type MascotTone = 'neutral' | 'busy' | 'good' | 'care'

/** 运行面板输出区的三种状态 —— 那块小鱼要跟着变 */
export type RunMascotState = 'running' | 'ok' | 'fail'

/**
 * 运行状态 → 用哪张姿态的图。
 *
 * 【为什么直接用已有姿态，不新开三个 key】
 * 查 docs/13 §3 的表，这三个场景**早就各有一张**了：
 *   running → `busy`  （#5 加载等待，「深潜绕圈游」正好就是「正在跑」）
 *   ok      → `yay`   （#6 答对，小庆祝）
 *   fail    → `soothe`（#9 编译运行报错，拍拍肩膀）
 * 另起三个新 key 会多出三张要出图、且和这三张长得几乎一样 —— 出图的钱花两遍。
 *
 * 【为什么成功不用 `milestone`】
 * `milestone` 是「人生第一次跑通代码」的一次性狂喜（#8），
 * 每跑通一次就狂喜一次，第一次的特殊感就没了。
 */
export const RUN_MASCOT_POSE: Record<RunMascotState, MascotPose> = {
  running: 'busy',
  ok: 'yay',
  fail: 'soothe'
}

// ──────────────────────────────────────────────────────────── 图池

/** 半身版的文件名后缀，例 `welcome-head_01.png`。要用它的原因见 `mascotKeysFor` */
export const HEAD_SUFFIX = '-head'

/**
 * 从 N 张同姿态的图里挑一张。
 *
 * 【为什么用 seed 而不是 Math.random()】
 * 随机数每被求值一次就换一张。而「该显示哪张图」会在**每次重渲染**时重新求值
 * （运行面板的输出区一直在重渲染：跑的过程中重渲染、出结果时又重渲染），
 * 结果不是「每次运行换一张」，而是**图在疯狂闪**。
 * seed 由「第几次运行」提供：每跑一次换一张，同一次运行纹丝不动。
 *
 * 取模两层是为了负数也不越界 —— 目前 seed 不会是负的，但取模的结果
 * 直接当数组下标用，这个函数以后被别处拿去用时不至于悄悄返回 undefined。
 */
export function pickVariantIndex(count: number, seed: number): number {
  if (count <= 0) return 0
  return ((Math.trunc(seed) % count) + count) % count
}

/**
 * 这一档是不是必须用**半身/头像**构图。
 *
 * 【这条规矩从哪来】docs/13 §2.2：全身图 512 缩到 32px 是 16 倍压缩，
 * 鲸鱼耳、围裙上的鲸鱼图案全丢，屏幕上只剩一个蓝点，认不出是谁。
 * 分界线画在 s 与 m 之间——m 档（80px）起全身图还看得清。
 */
export function needsPortrait(size: MascotSize): boolean {
  return MASCOT_SIZE_PX[size] < MASCOT_SIZE_PX.m
}

/**
 * 这个位置该按哪个 key 去找图，**按优先级排**。
 *
 * 小档位优先找半身版（`welcome-head_01.png`），没有再退回全身版（`welcome_01.png`）。
 *
 * 【为什么是「退回」而不是「必须」】
 * 半身版是**额外**要出的一批图，不是每个姿态都有。用户只给 `welcome` 出了半身版，
 * 那么侧栏 Logo 用半身版、别的小档位（设置页检测中的 `busy`）自动用全身版，
 * 界面上不会空一块。等哪天他补上了 `busy-head_01.png`，那个位置自己就换过去，
 * **一行代码都不用改**。
 */
export function mascotKeysFor(pose: MascotPose, size: MascotSize): string[] {
  return needsPortrait(size) ? [`${pose}${HEAD_SUFFIX}`, pose] : [pose]
}
