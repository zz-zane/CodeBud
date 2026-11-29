/**
 * 抽题候选池 —— 练习页随机组卷与 AI 出题共用（每日挑战已于 2026-11-28 删除）。
 *
 * 【这个文件为什么先于「每日挑战」出现】
 * 练习页原本自己拼了一个池子，但拼的时候**只把题目抓了出来，把「这题属于哪一课」丢了**：
 *
 *     out.push(...l.questions)        // ← lessonId 在这一步没了
 *
 * 丢了以后连锁出两个 bug，而且都不报错、只是安静地不对：
 *   1. 随机组卷答错的题进错题本，key 变成 `__random__:q1` —— 课名显示成 `__random__`，
 *      题干也显示不出来（因为按 `__random__` 查不到任何课）
 *   2. 错题本点「再练一次」答对也消除不掉（重开一局时 key 走回默认值，和原 key 对不上）
 *
 * 所以池子从第一天起就必须**带着宿主信息**。这个类型就是那条约束的载体：
 * 想拿到题目，就必须连 lessonId 一起拿着，没法再「不小心把它丢了」。
 */
import { shuffled } from './quiz-paper'
import type { Lesson, LessonStatus, Question } from './types'

/** 候选池里的一项：题目 + 它属于哪一课 */
export interface PoolItem {
  question: Question
  /** 宿主课 id。**这是错的根源，也是修的关键，永远不能丢**
   *  （错题本全局键 = 它 + 题 id，见 shared/question-key.ts） */
  lessonId: string
  /** 宿主课标题。存一份省得各处再查一次课；错题本列表、AI 出题提示词都要用 */
  lessonTitle: string
}

/**
 * 按给定条件收集候选题目。
 *
 * `statusOf` 和 `accept` 都从外面传进来，因为池子有两处用法、判定条件不一样：
 *   - 练习页随机组卷：`open | learned`（解锁了就能练）
 *   - 每日挑战：只用 `learned`（没学过的课不该出题考人）
 * 把条件做成参数，两处共用同一套「收集 + 带上宿主」的逻辑，不会各自写歪。
 *
 * 没有内容的课直接跳过 —— 192 门课里大部分还没有正文和题库，
 * 它们的 `questions` 是空数组，收进来只会稀释池子。
 */
export function buildPool(
  lessons: Lesson[],
  statusOf: (lessonId: string) => LessonStatus,
  accept: (status: LessonStatus) => boolean
): PoolItem[] {
  const out: PoolItem[] = []
  for (const l of lessons) {
    if (l.questions.length === 0) continue
    if (!accept(statusOf(l.id))) continue
    for (const q of l.questions) {
      out.push({ question: q, lessonId: l.id, lessonTitle: l.title })
    }
  }
  return out
}

/**
 * 从池子里挑 n 道题（Fisher-Yates 洗牌后取前 n）。
 *
 * `rng` 可注入：测试里塞一个确定性的假随机源，才能断言「挑出来的就是这几道」。
 * 直接用 `Math.random()` 的话测试只能验「挑出来了 n 道」，验不了「挑对了没有」。
 *
 * 池子不够 n 道就**有几道给几道** —— 不是错误，也不补空题
 * （硬凑 n 只会凑出重复的题）。
 *
 * 【和 `quiz-paper.ts` 的分工】
 * 这里只回答「**挑哪几道**」；挑完之后还要洗选项顺序、还要保证伴随数据跟着走，
 * 那是 `buildPaper()` 的事。练习页现在直接用 `buildPaper`（它内部就带洗牌 + 取前 n），
 * 本函数只剩每日挑战在用 —— 因为挑战要先按「出没出过」分成两半，再分别挑。
 */
export function pickFromPool(
  pool: PoolItem[],
  n: number,
  rng: () => number = Math.random
): PoolItem[] {
  return shuffled(pool, rng).slice(0, Math.max(0, Math.min(n, pool.length)))
}

// ---------------------------------------------------------------- 每日挑战

/**
 * 每日挑战里 AI 段的题数（客户端向 AI 要多少道）。
 *
 * 2026-10-10 晚 v3 主人令：单日题数产品上限取消——答对继续、答错立即停止，
 * 本地题一次抽**整个已学题库**（开始前可勾选今天想考的语言）。
 * AI 段不跟池子走：固定 20 道、拼在批次最前；后面接本地全池。
 * 与服务端 cloud/protocol.ts 的 CHALLENGE_RUN_MAX（5000 健全性上界）是两回事；
 * 与 AI 解析层 MAX_AI_QUESTIONS（shared/ai-question.ts）语义不同但恰好同值，
 * 等价单测钉住 CHALLENGE_AI_BLOCK ≤ MAX_AI_QUESTIONS。
 */
export const CHALLENGE_AI_BLOCK = 20
