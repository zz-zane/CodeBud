<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useQuizStore } from '../../../stores/quiz'
import { useSettingsStore } from '../../../stores/settings'
import { useProgressStore } from '../../../stores/progress'
import MiProgressBar from '../../base/MiProgressBar.vue'
import MiButton from '../../base/MiButton.vue'
import MiModal from '../../base/MiModal.vue'
import MiNumberRoll from '../../base/MiNumberRoll.vue'
import QuizChoice from './QuizChoice.vue'
import QuizFill from './QuizFill.vue'
import QuizCode from './QuizCode.vue'
import QuizCodeFill from './QuizCodeFill.vue'
import QuizCodeRun from './QuizCodeRun.vue'
import MiRichText from '../../base/MiRichText.vue'
import FavoriteStar from '../FavoriteStar.vue'
import { isRunGraded } from '../../../../../shared/run-grading'
import { QUIZ, VIDEO_UI } from '../../../lib/copy'
import { useVideoStore } from '../../../stores/video'
import { VIDEO_GENERATION_TEXT as VT } from '../../../../../shared/video-copy'
import { isSentinelLesson, parseQuestionKey } from '../../../../../shared/question-key'
import { usePhoneBackClose } from '../../../lib/phone-back-close'

// M4-01：全局练习遮罩（一次一题、顶部进度、计时、退出确认、结果页猫咪评价）
const quiz = useQuizStore()
const video = useVideoStore()
// 退出确认的正文要读设置（fav 模式 + 开关关着时不记账，文案得跟着变）——
// 选择逻辑在 QUIZ.exitConfirmBody 里（copy.ts），组件只负责取值
const settings = useSettingsStore()
const videoPreferred = computed(() => (settings.config as typeof settings.config & { learning?: { explainMode?: string } }).learning?.explainMode === 'video')
const dismissedVideoHints = ref(new Set<string>())
const videoCollapsed = ref(false)
// 课后练习结果页的自动已学回写（V2-14）走它 —— 判据与理由见下面 finished 的 watcher
const progress = useProgressStore()
// 结果页「去错题本」按钮（V1-22）跳路由用
const router = useRouter()

const isReview = computed(() => quiz.session?.mode === 'review')

/**
 * 结果页**不给「再来一遍」**的模式：每日复习。它是"每天第一次做完发奖励"的模式，同一张卷子
 * 刚做完、解析都看过了 —— 「再来一遍」等于拿着答案再填一遍。要接着练，关掉遮罩回复习页
 * 点「开始复习」，组的是**另一张**卷子。
 */
const noRestart = computed(() => isReview.value)

const exitConfirmOpen = ref(false)
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null

const s = computed(() => quiz.session)
const finished = computed(() => s.value?.finishedAt != null)
// 手机上系统返回 = 点退出：弹出「确认退出」，不直接丢进度（已结束时直接关闭）
usePhoneBackClose(
  () => Boolean(s.value),
  () => { if (finished.value) quiz.close(); else exitConfirmOpen.value = true }
)
const total = computed(() => s.value?.questions.length ?? 0)
const percent = computed(() =>
  total.value === 0 ? 0 : Math.round(((s.value?.index ?? 0) + 1) / total.value * 100)
)
const elapsedText = computed(() => {
  if (!s.value) return '00:00'
  const secs = Math.max(0, Math.floor((now.value - new Date(s.value.startedAt).getTime()) / 1000))
  const m = String(Math.floor(secs / 60)).padStart(2, '0')
  const ss = String(secs % 60).padStart(2, '0')
  return `${m}:${ss}`
})

const verdict = computed(() => QUIZ.resultOf(total.value === 0 ? 0 : quiz.correctCount / total.value, total.value))

/** QuizCodeRun 的锁：答对即封口 */
const codeRunLocked = computed(() => quiz.isCurrentCorrect === true)

/**
 * 错题本毕业行（V1-26）：本局有几道错题答对后**真写盘**毕业了。
 *
 * 数据源是 store 的 `QuizSession.lastCleared`（成功才累加，见 flushWrongbook）——
 * 组件不自己数"答对了几道 wrong 模式的题"，那种数法会把写盘失败也算成毕业。
 * 0 = 不显示（不是 wrong 模式、或一道都没毕业）。
 *
 * 注意它是**响应式跟涨的**：最后一题提交后才发的消除请求若还挂着，
 * 结果页先出来、回话一到行就补上 —— 这是刻意如此（宁可晚一拍，不报没发生的事）。
 */
const graduatedCount = computed(() => s.value?.lastCleared ?? 0)
/** 答对了、但要隔天再答对一次才移出的错题数（docs/41 §1） */
const pendingCount = computed(() => s.value?.lastPending ?? 0)

/**
 * 这一局**已判分且答错**的题数（V1-22 的回执行读数）。
 *
 * 【为什么走 `quiz.verdictAt(i)`】判分只有那一条路（真跑题型的结论在
 * store 的 runResults 里，组件自己算不出来）。没判分的题不算数：
 * 没答就是没答，不是答错（与 flushWrongbook 的记账口径同一条 ——
 * 拿"空答案现算出 false"当错题，是把没发生的事记成错）。
 */
const wrongsThisRun = computed(() => {
  const v = s.value
  if (!v) return 0
  let n = 0
  v.questions.forEach((_q, i) => {
    if (v.checked[i] && !quiz.verdictAt(i)) n++
  })
  return n
})

/**
 * 这一局的模式**答错记不记错题本** —— 与 store 的 flushWrongbook 逐字同一条
 * 判据（fav 看设置，其余模式全记）。回执行和「去错题本」都看它：
 * 在关了开关的 fav 局里说「已经记进错题本」，是拿没发生的事报喜。
 */
const recordsWrong = computed(
  () => s.value !== null && (s.value.mode !== 'fav' || settings.config.favWrongToBook)
)

/** 回执行的出现条件：结果页 + 真错了 + 真在记（三条缺一不出现） */
const showWrongReceipt = computed(
  () => finished.value && wrongsThisRun.value > 0 && recordsWrong.value
)

/**
 * 「这节课自动记成已学」的回执行（V2-14）的显示状态。由下面 finished 的
 * watcher 点亮 —— 只有"这一下真把课从没学翻成已学"才亮，早学过的课不报账。
 */
const autoLearned = ref(false)

/**
 * 当前这道题的全局键 —— ⭐ 拿它认人。
 *
 * 取的是 `session.keys[index]`，**不是**自己拿 `lessonId + id` 拼一个：
 * 会话的课号在 random/wrong/challenge/fav 这些模式下是哨兵（`__random__`），
 * 拼出来的键和错题本、收藏、练习史里那份对不上（`stores/quiz.ts` 记过这个现场）。
 * 键的真源只有 `startQuiz` 里那一次 —— 这里只读。
 *
 * 空串 = 这一局没给键（理论上不会有），此时不摆 ⭐：点下去会写进一条
 * `__random__:q1` 这种谁也找不回来的收藏。
 */
const currentKey = computed(() => {
  const v = s.value
  return v ? (v.keys[v.index] ?? '') : ''
})

function explainWrongWithVideo(): void {
  const question = quiz.current
  const session = s.value
  if (!question || !session) return
  const raw = session.answers[session.index]
  const answer = question.type === 'choice' && typeof raw === 'number' ? question.options[raw] ?? String(raw) : String(raw ?? '')
  const lesson = parseQuestionKey(currentKey.value).lessonId
  videoCollapsed.value = true
  video.open({ question: VIDEO_UI.QUESTION_FROM_WRONG(question.stem.slice(0, 300), answer.slice(0, 150)), wrongOption: answer.slice(0, 150), lessonId: lesson && !isSentinelLesson(lesson) ? lesson : undefined })
}

/**
 * 当前这道题的题型，这个版本认不认识。
 *
 * 用在两处：渲染分支的兜底、以及底部按钮是给"提交"还是给"跳过"。
 * **两处必须看同一个判断** —— 分开写的话，有一天会出现"界面说它不认识这道题，
 * 却还是给了个提交按钮"这种自相矛盾的状态。
 */
const knownType = computed(() => {
  const t = quiz.current?.type
  return (
    t === 'choice' ||
    t === 'fill' ||
    t === 'code' ||
    t === 'codefill' ||
    // 真跑题型。**加在这里还不够** —— 下面模板里的 `v-else-if` 分支也要跟着加一条，
    // 少任何一处，表现都是"界面说它认识这道题，却渲染成未知题型的兜底"（或反过来）。
    // 两处的判据不能各写一套：同步的那四个走 `knownType`，真跑的这两个走
    // `isRunGraded()`（那个函数是全项目"这题要不要真跑"的唯一判据）。
    t === 'codefix' ||
    t === 'codewrite'
  )
})

/**
 * 底部那排按钮要不要出现。
 *
 * 【真跑题型为什么不按 `checked` 判断——这一条 store 里专门留了话】
 * 其余题型"提交即锁"，所以 `checked` 一真就说明答题结束，按钮换成「下一题」是对的。
 * 真跑题型**答错了还能接着改、接着交**（`canSubmit` 特意为它留的规则），
 * 照 `checked` 换按钮的话，「提交」会在第一次答错后就消失 ——
 * 学员明明还有机会，按钮却没了。
 *
 * 所以它们的按钮排是：**「运行 / 提交」一直在**（在 `QuizCodeRun` 里面，
 * 因为那两个共用一份运行中的状态），这一排只在**已经交过之后**补一个「下一题」。
 * 交了之后想继续改也行 —— 两个按钮都还在，`checked` 会被下一次改动清掉。
 */
const showSkipRun = computed(() => {
  const q = quiz.current
  return !!q && isRunGraded(q) && s.value?.checked[s.value.index] !== true
})
const showActionRow = computed(() => {
  const q = quiz.current
  if (!q) return false
  if (!isRunGraded(q)) return true
  return s.value?.checked[s.value.index] === true
})

watch(
  () => s.value,
  (v) => {
    if (v && !v.finishedAt && !timer) {
      timer = setInterval(() => (now.value = Date.now()), 1000)
    } else if ((!v || v.finishedAt) && timer) {
      clearInterval(timer)
      timer = null
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  // 键盘监听同款兜底（V2-37）：卸载时可能没走过 watch 的关闭分支
  window.removeEventListener('keydown', onQuizKey)
  if (timer) clearInterval(timer)
})

/**
 * 结果页的自动已学回写（V2-14）。2026-10-16 主人裁定「做了题之后应该自动变
 * 已学，**也能**自己标记是否已学」——后半句是课页那颗手动按钮，原样保留。
 *
 * 【为什么落在"结果页出现"这一拍】finish() 一落这一局就结束了，此刻把课
 * 记成已学：解锁链当场往下走一步，课页的「下一课 →」也跟着有了去处。
 * 用户不用再猜"练习做完了算不算学完"。
 *
 * 【为什么只有 lesson 模式】其余模式的 lessonId 是哨兵（`__random__` 这些，
 * 见 QuizSession 字段注释），拿它去记已学等于往档案里写一节不存在的课。
 * 只有 lesson 模式带真课号。
 *
 * 【为什么先查 learned 再标】markLearned 本身幂等，但"本来就会"的课再练
 * 一遍不该弹"自动记成已学"的回执行 —— 回执行只报这一下真实发生的翻转。
 *
 * 【为什么不弹 toast】结果页自己有一条回执行（QUIZ.AUTO_LEARNED）；
 * toast 会压在遮罩层上再说一遍同一件事。
 */
watch(finished, (fin) => {
  if (!fin) {
    autoLearned.value = false
    return
  }
  const v = s.value
  if (!v || v.mode !== 'lesson') return
  if (progress.profile.learned.includes(v.lessonId)) return
  progress.markLearned(v.lessonId, true)
  autoLearned.value = true
})

// 重开一局交给 store —— 组件里那份漏了 keys，见 stores/quiz.ts 的 restart()
function restart() {
  quiz.restart()
}

/**
 * 键盘纪律（V2-37，2026-10-16 主人裁定「应用确实需要 Esc 习惯」）。
 *
 * 【修的是两件事】
 *   ① Esc 无反应：全应用每个弹层、全屏菜单都能 Esc 关，唯独这块最大的浮层
 *      没挂 —— 按 Esc 想退出/暂停一律石沉大海。
 *   ② 焦点不进来：从「开始挑战」按钮点开之后，焦点还留在蒙层背后那颗按钮上，
 *      Tab 先在看不见的页面上游走才轮到浮层。
 *
 * 【Esc 的落点】做题中 → 走现成的退出确认框（防误退，与 ✕ 同一个落点，
 * 不是新语义）；结果页 → 直接收（这一局都结算完了，没有可丢的东西，
 * 再多问一次是噪音）。
 *
 * 【套娃弹层的礼让】退出确认/奖励图/参考答案卡都是 MiModal（Teleport 到 body）。
 * 它们开着时，Esc 归它们处理 —— 判据就是页面上有 .mi-modal-mask。
 * 没有这道礼让的话，一次 Esc 会同时命中两边：MiModal 关掉确认框、
 * 这个监听又立刻把它开回来（或反过来），按一下等于没按。
 */
const panel = ref<HTMLElement | null>(null)
/** 打开时的焦点来处；关闭时还给它（元素还在场才还）—— 与 MiModal/FullscreenMenu 同一套 */
let restoreTo: HTMLElement | null = null

function focusables(): HTMLElement[] {
  const root = panel.value
  if (!root) return []
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => !el.hasAttribute('disabled'))
}

function trapTab(e: KeyboardEvent): void {
  // 套娃弹层自带陷阱（MiModal 的）：焦点在它们那儿时不要抢
  if (document.querySelector('.mi-modal-mask')) return
  const els = focusables()
  if (els.length === 0) {
    e.preventDefault()
    panel.value?.focus()
    return
  }
  const first = els[0]
  const last = els[els.length - 1]
  const active = document.activeElement
  const inside = active instanceof HTMLElement && els.includes(active)
  if (e.shiftKey && (!inside || active === first)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && (!inside || active === last)) {
    e.preventDefault()
    first.focus()
  }
}

function onQuizKey(e: KeyboardEvent): void {
  if (videoCollapsed.value) return
  if (e.key === 'Tab') {
    trapTab(e)
    return
  }
  if (e.key !== 'Escape') return
  // 套娃弹层开着：礼让（理由见上面）
  if (document.querySelector('.mi-modal-mask')) return
  if (finished.value) {
    quiz.close()
    return
  }
  if (s.value) exitConfirmOpen.value = true
}

watch(
  () => !!s.value,
  (open) => {
    if (open) {
      restoreTo = document.activeElement instanceof HTMLElement ? document.activeElement : null
      window.addEventListener('keydown', onQuizKey)
      // 焦点进面板（tabindex="-1"）：Tab 从下一格开始就是浮层里的内容，
      // 而不是蒙层背后那张看不见的页面。面板本身不是激活目标，压掉焦点环。
      void nextTick(() => panel.value?.focus())
    } else {
      videoCollapsed.value = false
      window.removeEventListener('keydown', onQuizKey)
      if (restoreTo?.isConnected) restoreTo.focus()
      restoreTo = null
    }
  },
  { immediate: true }
)

/**
 * 结果页的「去错题本」（V1-22 + V2-16，2026-10-16 主人裁定「要给入口必须优化」）。
 * 收遮罩 + 落到练习页的**错题本页签**。走 quiz.close() 而不是手动置空：
 * 收尾补账/浮层计数都在它里面，绕过去等于开第二条关局路径。
 * query 让练习页直接停在错题本页签（PracticeView 读 `?tab=`，同总览页
 * `?card=` 的深链口径）。
 */
function goWrongbook(): void {
  quiz.close()
  void router.push({ path: '/practice', query: { tab: 'wrongbook' } })
}

function confirmExit() {
  quiz.close()
  exitConfirmOpen.value = false
}
</script>

<template>
  <Teleport to="body">
    <button v-if="s && videoCollapsed" type="button" class="resume-quiz" @click="videoCollapsed = false; nextTick(() => panel?.focus())">{{ VT.resumeQuiz }}</button>
    <Transition name="quiz">
      <div v-if="s && !videoCollapsed" class="quiz-mask">
        <div
          ref="panel"
          class="quiz-panel"
          tabindex="-1"
          role="dialog"
          aria-modal="true"
          :aria-label="QUIZ.DIALOG_LABEL"
        >
          <!-- 顶栏：进度 + 计时 + 退出 -->
          <div class="quiz-head">
            <span class="quiz-count">
              <MiNumberRoll
                :value="finished ? QUIZ.FINISHED : QUIZ.progress(s.index, total)"
              />
            </span>
            <span v-if="!finished" class="quiz-timer">⏱ {{ elapsedText }}</span>
            <button
              type="button"
              class="quiz-close"
              :title="QUIZ.EXIT_TITLE"
              :aria-label="QUIZ.EXIT_TITLE"
              @click="exitConfirmOpen = true"
            >
              ✕
            </button>
          </div>
          <MiProgressBar :percent="finished ? 100 : percent" :height="5" />

          <!-- 结果页 -->
          <div v-if="finished" class="quiz-body quiz-result">
            <div class="result-badge-wrap" :class="verdict.pose === 'yay' ? 'yay mi-check-pop' : 'soothe'" aria-hidden="true">
              <svg v-if="verdict.pose === 'yay'" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path class="mi-check-stroke" pathLength="1" d="M20 6 9 17l-5-5"/></svg>
              <svg v-else width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            </div>
            <div class="result-score"><MiNumberRoll :value="QUIZ.score(quiz.correctCount, total)" /></div>
            <!-- 错题本毕业行（V1-26）：只在 wrong 模式真毕业过才出现 -->
            <div v-if="graduatedCount > 0" class="result-graduated">
              {{ QUIZ.graduated(graduatedCount) }}
            </div>
            <div v-if="pendingCount > 0" class="result-pending" data-testid="result-pending">
              {{ QUIZ.pendingCheck(pendingCount) }}
            </div>
            <!-- 错题回执行（V1-22）：错了 + 真在记才有这句；去向做成下面那颗按钮 -->
            <div v-if="showWrongReceipt" class="result-wrongs">
              {{ QUIZ.wrongReceipt(wrongsThisRun) }}
            </div>
            <!-- 自动已学回执行（V2-14）：这节课刚被这一局翻成「已学」才有 -->
            <div v-if="autoLearned" class="result-learned">
              {{ QUIZ.AUTO_LEARNED }}
            </div>
            <div class="result-text">{{ verdict.text }}</div>
            <div class="result-actions">
              <!-- 复习**不给「再来一遍」**（理由见上面 noRestart 的注释）。
                   「去错题本」是 ghost：顺路看看，不是这一拍的主动作（主动作在右侧）。 -->
              <MiButton v-if="showWrongReceipt" variant="ghost" @click="goWrongbook">
                {{ QUIZ.GO_WRONGBOOK }}
              </MiButton>
              <MiButton v-if="noRestart" variant="primary" @click="quiz.close()">
                {{ QUIZ.DONE }}
              </MiButton>
              <template v-else>
                <MiButton variant="secondary" @click="restart">{{ QUIZ.RESTART }}</MiButton>
                <MiButton variant="primary" @click="quiz.close()">{{ QUIZ.DONE }}</MiButton>
              </template>
            </div>
          </div>

          <!-- 答题区 -->
          <div v-else-if="quiz.current" class="quiz-body">
            <!--
              题干行：题干 + 行尾那颗 ⭐（题目收藏，学习闭环 §6）。

              ⭐ 放在**题干这一行**而不是结果页：收藏是题目的属性，
              跟"这一次答没答对"没关系。做一半觉得这题该留着，
              当场就能收 —— 等结果页的话，中途退出就收不成了。
            -->
            <div class="quiz-stem">
              <!-- 题干也过 `MiRichText`：内容里的题干带内联标记
                   （2026-09-15 实测 58 条里 26 条，例如「租仓库的时候要是没租到，
                   `malloc` 叼回来的是 ____。」）。裸插值会把反引号一起显示出来 -->
              <!-- class 会落到 MiRichText 的单根 span 上（配合下面的 .stem-text
                   加固；修复前它是无根 Fragment，attrs 会被整个丢弃） -->
              <MiRichText :text="quiz.current.stem" class="stem-text" />
              <FavoriteStar
                v-if="currentKey"
                class="quiz-stem-star"
                :q-key="currentKey"
                :question="quiz.current"
                :source="s.mode"
              />
            </div>

            <QuizChoice
              v-if="quiz.current.type === 'choice'"
              :question="quiz.current"
              :user-answer="(s.answers[s.index] as number | null)"
              :submitted="s.checked[s.index]"
              @update="quiz.answerCurrent"
            />
            <QuizFill
              v-else-if="quiz.current.type === 'fill'"
              :question="quiz.current"
              :user-answer="String(s.answers[s.index] ?? '')"
              :submitted="s.checked[s.index]"
              @update="quiz.answerCurrent"
              @submit="quiz.canSubmit && !s.checked[s.index] && quiz.submit()"
            />
            <QuizCode
              v-else-if="quiz.current.type === 'code'"
              :question="quiz.current"
              :user-answer="String(s.answers[s.index] ?? '')"
              :submitted="s.checked[s.index]"
              @update="quiz.answerCurrent"
              @submit="quiz.canSubmit && !s.checked[s.index] && quiz.submit()"
            />
            <QuizCodeFill
              v-else-if="quiz.current.type === 'codefill'"
              :question="quiz.current"
              :user-answer="String(s.answers[s.index] ?? '')"
              :submitted="s.checked[s.index]"
              @update="quiz.answerCurrent"
            />
            <!--
              真跑题型（代码改错 / 写代码大题）。两个类型共用这一个组件 ——
              它们的界面差别只有"预填什么代码"和"头顶那句提示"，其余四样
              （运行链路、输出比对、报错讲解卡、两个按钮）必须永远一致。
              理由写在 QuizCodeRun.vue 的开头。

              `@run` 交回 store 记的是**结果**（`RunResult`）而不是对错：
              "对错"是从结果算出来的，而且中间还有"没跑通"这第三种状态（见 stores/quiz.ts）。
              它还多带一个**开跑那一刻的题号**（`:index` 的快照，由组件在第一个
              await 之前钉下）—— 真跑是异步的，跑完时 `s.index` 可能已经被
              「下一题」换走，落账必须落在发起的那一格（见 store 的 `recordRun`）。
            -->
            <QuizCodeRun
              v-else-if="isRunGraded(quiz.current)"
              :question="quiz.current"
              :index="s.index"
              :session-id="s.sessionId"
              :user-answer="String(s.answers[s.index] ?? '')"
              :result="s.runResults[s.index]"
              :can-submit="quiz.canSubmit"
              :can-reveal="quiz.canRevealReference"
              :submitted="s.checked[s.index]"
              :wrong="quiz.isCurrentCorrect === false"
              :auto-reveal="quiz.shouldAutoRevealReference"
              :locked="codeRunLocked"
              @update="quiz.answerCurrent"
              @run="quiz.recordRun"
              @submit="quiz.submitRun()"
              @seen-auto-reveal="quiz.ackAutoReveal()"
            />
            <!--
              ⚠️ 这个兜底**必须是最后一条**，而且**必须显示点什么**。

              原来这里挂的是 `<QuizCode v-else>` —— 那是"三分支假设"的写法：
              内容里任何一个这个版本不认识的题型，都会被**静默地当成代码阅读题**
              渲染出来。学员看到的是一道题干问 A、界面答 B 的题，
              而没有任何地方报错。加 codefill 时差点又踩进去：
              新分支写 `v-else-if` 之后，最后一个 `v-else` 会顺位接管所有未知题型。
              所以每一种题型都写全 `v-else-if`，兜底留给"真的不认识"，
              并且给它一句能落地的话 + 一条出路（跳过），而不是一片空白。
            -->
            <div v-else class="quiz-unknown">
              <div class="unknown-text">{{ QUIZ.UNKNOWN_TYPE }}</div>
            </div>

            <!--
              判分后：猫咪解析卡 + 下一题

              ⚠️ 这里**不能**用 `s.checked[s.index]` 当判据。对真跑题型来说，
              答错之后 `checked` 也是 true，照它显示的话**错一次就把答案讲完了** ——
              而真跑题型的解析本身就是答案（「改成 `i <= 5` 就对了」），
              上面那张诊断卡特意只说"哪儿错了、拿到什么、要什么"，
              就是为了不越过这道线。门槛统一收在 store 的 `canShowExplanation` 里。

              【2026-09-22：真跑题型那条路现在多了两张面孔，别和这里混淆】
              真跑题型答错时，屏幕上会依次出现三样，各管各的：
                ① `QuizRunDiagnosis`（在 QuizCodeRun 内部）—— 见诊断，**不含答案**
                ② 这个 `quiz-explain` 卡 —— 讲答案
                ③ `QuizReferenceModal` —— 自动弹（错够两次）或按钮（随时）
              ①③ 都归 `QuizCodeRun` 管；这里只管 ②，判据一个都不变。
            -->
            <Transition name="mi-err-card" appear>
              <div v-if="quiz.canShowExplanation" class="quiz-explain" :class="quiz.isCurrentCorrect ? 'ok' : 'bad'">
                <div class="explain-icon-badge" :class="quiz.isCurrentCorrect ? 'ok mi-check-pop' : 'bad mi-shake'" aria-hidden="true">
                  <svg v-if="quiz.isCurrentCorrect" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path class="mi-check-stroke" pathLength="1" d="M20 6 9 17l-5-5"/></svg>
                  <svg v-else width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                </div>
                <div class="explain-body">
                  <div class="explain-title">
                    {{ quiz.isCurrentCorrect ? QUIZ.CORRECT : QUIZ.WRONG }}
                  </div>
                  <!--
                    解析文案过 `MiRichText`：内容里是**按有内联标记写的**
                    （2026-09-15 实测 58 条 `explanation` 里 46 条含反引号或星号，
                    例如「`malloc` 是租，`free` 是还」）。
                    裸插值会把反引号原样摆给学员看，和错误讲解卡是同一个 bug ——
                    那一处修过之后漏了这一处。理由见 lib/rich-text.ts。
                  -->
                  <div class="explain-text"><MiRichText :text="quiz.current.explanation" /></div>
                </div>
              </div>
            </Transition>

            <MiButton v-if="quiz.isCurrentCorrect === false" variant="secondary" icon="play" @click="explainWrongWithVideo">{{ VT.explainWrong }}</MiButton>
            <div v-if="quiz.isCurrentCorrect === false && !dismissedVideoHints.has(currentKey) && (videoPreferred || (s.wrongCounts[s.index] ?? 0) >= 2)" class="video-hint">
              <span>{{ VIDEO_UI.WRONG_HINT }}</span><MiButton size="sm" variant="primary" @click="explainWrongWithVideo">{{ VIDEO_UI.WRONG }}</MiButton><MiButton size="sm" variant="ghost" @click="dismissedVideoHints.add(currentKey)">{{ VIDEO_UI.DISMISS }}</MiButton>
            </div>
            <!-- 真跑题还没交上卷（跑不通就交不了）：给一个出口，按答错记进错题本，免得卡死在这一题 -->
            <div v-if="showSkipRun" class="quiz-actions">
              <MiButton variant="ghost" data-action="skip-run" @click="quiz.skipRunGraded()">{{ QUIZ.SKIP_RUN }}</MiButton>
            </div>
            <div v-if="showActionRow" class="quiz-actions">
              <!--
                未知题型没有"提交"可点（它压根没法判分），给的是"跳过"。
                跳过走的是 store 现成的 `next()`：它不改 `checked[i]`，
                所以 `finish()` 不会把这道题记进错题本，`correctCount` 也不计它 ——
                正是"跳过"该有的语义，不用新加动作。
              -->
              <MiButton v-if="!knownType" variant="secondary" @click="quiz.next()">
                {{ QUIZ.SKIP_UNKNOWN }}
              </MiButton>
              <!--
                真跑题型交过之后的那一个「下一题」。**不能合并进下面那条 `v-else`** ——
                那条的前提是"其余题型提交即锁"，而真跑题型提交之后按钮排还得留着
                「运行 / 提交」（答错了还能再改）。所以它的「下一题」是**追加**，
                不是替换。
              -->
              <MiButton
                v-else-if="isRunGraded(quiz.current)"
                variant="primary"
                @click="quiz.next()"
              >
                {{ s.index < total - 1 ? QUIZ.NEXT : QUIZ.SEE_RESULT }}
              </MiButton>
              <MiButton
                v-else-if="!s.checked[s.index]"
                variant="primary"
                :disabled="!quiz.canSubmit"
                @click="quiz.submit()"
              >
                {{ QUIZ.SUBMIT }}
              </MiButton>
              <MiButton
                v-else
                variant="primary"
                @click="quiz.next()"
              >
                {{ s.index < total - 1 ? QUIZ.NEXT : QUIZ.SEE_RESULT }}
              </MiButton>
            </div>
          </div>
        </div>

        <!-- 退出确认 -->
        <!-- 正文按模式与设置选（QUIZ.exitConfirmBody）——fav + 开关关着时
             这一局不记账，不能说"答错的题会照常进错题本"（2026-10-01 复核修复） -->
        <MiModal v-model:visible="exitConfirmOpen" :title="QUIZ.EXIT_CONFIRM_TITLE" :width="360">
          <p class="exit-text">{{ QUIZ.exitConfirmBody(s.mode, settings.config.favWrongToBook) }}</p>
          <template #footer>
            <MiButton variant="ghost" @click="exitConfirmOpen = false">{{ QUIZ.EXIT_CANCEL }}</MiButton>
            <MiButton variant="danger" @click="confirmExit">{{ QUIZ.EXIT_CONFIRM }}</MiButton>
          </template>
        </MiModal>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.resume-quiz { position:fixed; z-index:9001; top:12px; right:12px; padding:8px 12px; border:1px solid var(--mi-border); border-radius:var(--mi-radius); background:var(--mi-card); color:var(--mi-text); cursor:pointer; }
.video-hint { display:flex; align-items:center; gap:var(--mi-sp-2); padding:var(--mi-sp-3); background:var(--mi-blue-light); border-radius:var(--mi-radius); }.video-hint span { flex:1; }
.quiz-mask {
  position: fixed;
  inset: 0;
  z-index: 9000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--mi-overlay) 45%, transparent);
}
.quiz-panel {
  width: 640px;
  max-width: 92vw;
  max-height: 86vh;
  display: flex;
  flex-direction: column;
  background: var(--mi-bg);
  border-radius: var(--mi-radius-lg);
  box-shadow: 0 16px 48px color-mix(in srgb, var(--mi-overlay) 30%, transparent);
  overflow: hidden;
  position: relative;
}
/* 面板的 tabindex="-1" 只为接住焦点并当 Tab 陷阱的边界（V2-37），
   不是可见控件：整块面板描焦点环既吵又随主题串味，压掉。 */
.quiz-panel:focus {
  outline: none;
}
.quiz-head {
  display: flex;
  align-items: center;
  gap: var(--mi-sp-3);
  padding: var(--mi-sp-4) var(--mi-sp-4) var(--mi-sp-3);
}
.quiz-count {
  font-size: var(--mi-fs-label);
  font-weight: 500;
  color: var(--mi-text);
}
.quiz-timer {
  font-family: var(--mi-code);
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-3);
}
.quiz-close {
  margin-left: auto;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--mi-text-3);
  font-size: var(--mi-fs-label);
  cursor: var(--mi-cursor, pointer);
  transition: background 0.15s ease;
}
.quiz-close:hover {
  background: var(--mi-blue-light);
  color: var(--mi-text);
}
.quiz-body {
  padding: var(--mi-sp-4) var(--mi-sp-6) var(--mi-sp-6);
  overflow-y: auto;
}
.quiz-stem {
  /*
   * flex 只为把那颗 ⭐ 顶到右上角：题干长起来是好几行，
   * 让它跟在最后一行末尾的话，题一长星星就跑到屏幕中间去了（还随题干长度上下跳）。
   */
  display: flex;
  align-items: flex-start;
  gap: var(--mi-sp-2);
  font-size: var(--mi-fs-body);
  font-weight: 500;
  line-height: 1.8;
  margin-bottom: var(--mi-sp-4);
}
/*
 * 2026-10-01 竖柱事故的加固层：MiRichText 现在是单根 span（事故根因已修），
 * 但 flex 的默认 min-width:auto（= min-content）仍可能让长题干挤压 ⭐ 或溢出。
 * flex:1 + min-width:0 把 span 钉成唯一可收缩项。
 * 顺带：这个 class 能落到 span 上，本身就是「修复后 attrs 穿透链没断」的活体检查。
 */
.stem-text {
  flex: 1;
  min-width: 0;
}
.quiz-stem-star {
  margin-left: auto;
  flex-shrink: 0;
}
.quiz-explain {
  display: flex;
  align-items: flex-start;
  gap: var(--mi-sp-3);
  margin-top: var(--mi-sp-4);
  padding: var(--mi-sp-3) var(--mi-sp-4);
  border-radius: var(--mi-radius-sm);
  font-size: var(--mi-fs-label);
  line-height: 1.8;
}
/* min-width:0 是必须的：flex 子项默认不肯缩到内容宽度以下，长解析会把卡片撑破 */
.explain-body {
  flex: 1;
  min-width: 0;
}
.quiz-explain.ok {
  /* 这两个正是 --mi-success-fill / --mi-error-fill 的浅色值，
     别处（QuizChoice / QuizFill / QuizReview）早就并进令牌了，只有这里还留着字面量 ——
     深色下它就是课文旁边两块刺眼的浅色块。 */
  background: var(--mi-success-fill);
  border: 1px solid color-mix(in srgb, var(--mi-success) 60%, transparent);
}
.quiz-explain.bad {
  background: var(--mi-error-fill);
  border: 1px solid color-mix(in srgb, var(--mi-error) 60%, transparent);
}
.explain-title {
  font-weight: 500;
  margin-bottom: var(--mi-sp-1);
}
.quiz-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: var(--mi-sp-4);
}
/* 题型兜底：样子要像一个"提示"，不是一个"错误"。它多半不是学员做错了什么，
   而是内容和程序版本对不上（见 copy.ts 的 UNKNOWN_TYPE） */
.quiz-unknown {
  padding: var(--mi-sp-4);
  border: 1px dashed var(--mi-border);
  border-radius: var(--mi-radius-sm);
  background: var(--mi-bg);
}
.unknown-text {
  font-size: var(--mi-fs-label);
  color: var(--mi-text-2);
  line-height: 1.8;
}
.quiz-result {
  text-align: center;
  padding: 36px var(--mi-sp-6);
}
.result-score {
  font-family: var(--mi-font-title);
  font-size: var(--mi-fs-title);
  font-weight: 500;
  margin: var(--mi-sp-3) 0 var(--mi-sp-2);
}
/* 错题本毕业行（V1-26）：蓝墨那支（对比度审计过） */
.result-pending { color: var(--mi-text-2); font-size: var(--mi-fs-label); }
.result-graduated {
  font-size: var(--mi-fs-label);
  font-weight: 500;
  color: var(--mi-blue-ink);
  margin-bottom: var(--mi-sp-2);
}
/* 错题回执行（V1-22）：与毕业行同族（蓝墨 13px 600，同为"账目行"） */
.result-wrongs {
  font-size: var(--mi-fs-label);
  font-weight: 500;
  color: var(--mi-blue-ink);
  margin-bottom: var(--mi-sp-2);
}
/* 自动已学回执行（V2-14）：同上，账目行一族 */
.result-learned {
  font-size: var(--mi-fs-label);
  font-weight: 500;
  color: var(--mi-blue-ink);
  margin-bottom: var(--mi-sp-2);
}
.result-text {
  font-size: var(--mi-fs-body);
  color: var(--mi-text-2);
  margin-bottom: var(--mi-sp-6);
}
.result-actions {
  display: flex;
  justify-content: center;
  gap: var(--mi-sp-3);
}
.exit-text {
  font-size: var(--mi-fs-label);
  color: var(--mi-text-2);
  line-height: 1.8;
}
.quiz-enter-active,
.quiz-leave-active {
  transition: opacity var(--mi-dur) var(--mi-ease-out);
}
.quiz-enter-active .quiz-panel,
.quiz-leave-active .quiz-panel {
  transition: transform var(--mi-dur) var(--mi-ease-out);
}
.quiz-enter-from,
.quiz-leave-to {
  opacity: 0;
}
.quiz-enter-from .quiz-panel,
.quiz-leave-to .quiz-panel {
  transform: scale(0.96);
}
.result-badge-wrap {
  width: 72px;
  height: 72px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 16px;
  background: var(--mi-card);
  border: 2px solid var(--mi-border);
}
.result-badge-wrap.yay {
  border-color: var(--mi-success);
  color: var(--mi-success);
  background: var(--mi-success-fill);
}
.result-badge-wrap.soothe {
  border-color: var(--mi-warn);
  color: var(--mi-warn);
  background: color-mix(in srgb, var(--mi-warn) 15%, var(--mi-card));
}
.explain-icon-badge {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 2px;
}
.explain-icon-badge.ok {
  background: var(--mi-success-fill);
  color: var(--mi-success);
}
.explain-icon-badge.bad {
  background: var(--mi-error-fill);
  color: var(--mi-error);
}
</style>
