<script setup lang="ts">
import MiIcon from '../base/MiIcon.vue'
/**
 * 运行面板：语言选择 + 代码编辑器 + 输入框 + 运行按钮 + 输出区。
 *
 * 【布局为什么是上下而不是左右】
 * 屏幕左边有侧栏，窄一点的笔记本上左右并排会把编辑器和输出都挤成细条，
 * 长一点的代码就得左右拖着看。上下摆则天然适应窄屏，也贴合
 * 「先在上边写、再往下看结果」的直觉。
 *
 * 【「正在运行中」为什么要做得这么重】
 * 代码从点下按钮到出结果，中间要编译、要跑，可能好几秒。
 * 这几秒里界面如果只是「安静地等着」，零基础用户的第一反应是
 * 「是不是卡死了？」，然后开始狂点按钮。所以这里三重提示：
 * 按钮转圈变文字、编辑器变暗锁住、输出区出现跳动的点。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAiAssistantStore } from '../../stores/ai-assistant'
import { useRunnerStore } from '../../stores/runner'
import { useContentStore } from '../../stores/content'
import { useSettingsStore } from '../../stores/settings'
import { LANG_LABEL } from '../../lib/labels'
import { ACTION, AI_ASSISTANT, ERROR_UI, REMOTE_GATE, RUNNER_UI, TOAST } from '../../lib/copy'
import { isRemote } from '../../lib/asset-base'
import { EDITOR_LANGS, shouldRestoreFocus } from '../../lib/editor-setup'
import { prefersReducedMotion } from '../../lib/number-roll'
import { detectIdeOnce, planIdeChoice, type IdePickHint } from '../../lib/ide-detect'
import { runView } from '../../lib/run-result-view'
import MiButton from '../base/MiButton.vue'
import MiInput from '../base/MiInput.vue'
import MiRichText from '../base/MiRichText.vue'
import MiSelect from '../base/MiSelect.vue'
import { toast } from '../base/toast'
import CodeEditor from './CodeEditor.vue'
import RunLiveInput from './RunLiveInput.vue'
import FileTabs from './FileTabs.vue'
import { entryFileOf } from '../../../../shared/project-files'
import { errorMarksOf, type ErrorMark } from '../../lib/run-diagnosis'
import IdePickerModal from './IdePickerModal.vue'
import type { IdeCandidate, IdeCodePayload, LangOfCode } from '../../../../shared/types'

const runner = useRunnerStore()
const content = useContentStore()
const settings = useSettingsStore()
const router = useRouter()

const LANG_OPTIONS = EDITOR_LANGS.map((l) => ({ label: LANG_LABEL[l], value: l }))

/**
 * MiSelect 认的是 string，这里做一次收窄，别让 any 漏进 store。
 *
 * 必须走 `setLang` 而不是直接 `runner.lang = v`：换语言时编辑器里的代码可能
 * 要跟着一起换（编辑器里还是一条没改过的示例时），清结果也在里面。
 * 直接赋值就会退回「选中的语言和编辑器里的代码各说各话」那个 bug —— 见 shared/samples.ts。
 */
const langModel = computed({
  get: () => runner.lang as string,
  set: (v: string) => {
    if (v !== runner.lang) {
      runner.setLang(v as LangOfCode)
      toast(TOAST.LANG_SWITCH_DRAFT_HINT, 'info')
    }
  }
})

/** 空代码不给跑：省一次编译，也避免用户对着「没输出」发懵 */
// 手机浏览器里没有本机编译器 / IDE（这些通道不在远程白名单里）：运行禁用并说明，IDE 与导出入口不显示
const remote = isRemote()
const canRun = computed(() => !remote && !runner.running && runner.code.trim().length > 0)

// ── A. 运行按钮三态（idle → running → done，约 1.2s 后回 idle；出错直接回 idle）──
type RunBtnState = 'idle' | 'running' | 'done'
const runBtnState = ref<RunBtnState>(runner.running ? 'running' : 'idle')
const runBtnWrap = ref<HTMLElement | null>(null)
let runDoneTimer: ReturnType<typeof setTimeout> | undefined
let runWidthTimer: ReturnType<typeof setTimeout> | undefined

function animateRunBtnWidth(prevW: number): void {
  if (prefersReducedMotion() || !prevW) return
  const btn = runBtnWrap.value?.querySelector<HTMLElement>('.run-action-btn')
  if (!btn) return
  clearTimeout(runWidthTimer)
  btn.style.width = ''
  const nextW = btn.getBoundingClientRect().width
  if (!nextW || Math.abs(nextW - prevW) < 1) return
  btn.style.width = `${prevW}px`
  void btn.offsetWidth
  btn.style.width = `${nextW}px`
  runWidthTimer = setTimeout(() => { btn.style.width = '' }, 220)
}

function resetRunDone(): void {
  clearTimeout(runDoneTimer)
  if (runBtnState.value === 'done') {
    const prevW = runBtnWrap.value?.querySelector<HTMLElement>('.run-action-btn')?.getBoundingClientRect().width ?? 0
    runBtnState.value = 'idle'
    void nextTick(() => animateRunBtnWidth(prevW))
  }
}

watch(
  () => runner.running,
  (running, wasRunning) => {
    clearTimeout(runDoneTimer)
    const prevW = runBtnWrap.value?.querySelector<HTMLElement>('.run-action-btn')?.getBoundingClientRect().width ?? 0
    if (running) {
      runBtnState.value = 'running'
    } else if (wasRunning && runner.lastResult?.ok && !runner.lastResult.canceled && canRun.value) {
      runBtnState.value = 'done'
      runDoneTimer = setTimeout(() => {
        const w = runBtnWrap.value?.querySelector<HTMLElement>('.run-action-btn')?.getBoundingClientRect().width ?? 0
        runBtnState.value = 'idle'
        void nextTick(() => animateRunBtnWidth(w))
      }, 1200)
    } else {
      runBtnState.value = 'idle'
    }
    void nextTick(() => animateRunBtnWidth(prevW))
  }
)

watch(canRun, (ok) => {
  if (!ok && runBtnState.value === 'done') resetRunDone()
})

const runBtnLabel = computed(() => {
  if (runBtnState.value === 'running') return RUNNER_UI.RUNNING
  if (runBtnState.value === 'done') return RUNNER_UI.OK
  return multiFile.value && entryName.value ? RUNNER_UI.runEntry(entryName.value) : RUNNER_UI.RUN
})

// ---- 快捷键与状态栏（docs/43 J7）
const cursor = ref({ line: 1, col: 1 })
/** 编辑器里当前还在的报错行（插行后会移动、改掉的会消失）；「第 N 行」按钮看它，不看旧的报错文字 */
const liveErrorLines = ref<number[]>([])
const showKeys = ref(false)
function runFromKey(): void {
  if (canRun.value) void runner.run({ project: true })
}
function stopFromKey(): void {
  if (runner.running) void runner.cancel()
}
/** 焦点不在编辑器里（比如在输出框输入）时也能用 F5 / Ctrl+Enter / Shift+F5；编辑器自己处理过的不重复 */
function onPanelKey(e: KeyboardEvent): void {
  if (e.defaultPrevented) return
  if (e.key === 'F5' && e.shiftKey) { e.preventDefault(); stopFromKey() }
  else if (e.key === 'F5' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); runFromKey() }
  else if (e.key === 'Escape' && showKeys.value) showKeys.value = false
}

/**
 * 「🛠 本地 IDE 打开」和「📤 导出并复制路径」的行内反馈
 * （未配置 / 路径找不到 / 这次没成）。`settings: true` 的那几档配一个
 * 「去设置」按钮 —— 没配置和路径失效的下一步都是去设置页，只是问题不同。
 *
 * 【为什么走行内提示而不是弹窗或纯 toast】三种失败的下一步各不相同
 * （去配置 / 换路径 / 看系统原话重试），而且有两条要带正文（路径、
 * 系统详情）。toast 一闪而过、塞不下按钮；弹窗太重。摆输出区上沿
 * 和 `envIssue` 的 GO_SETTINGS 是同一种做法（同一对 .callout/.callout-action）。
 */
const ideIssue = ref<{ text: string; settings: boolean } | null>(null)

/**
 * 「打开 / 导出」有一个在飞（2026-10-17 夜间批）。
 *
 * 【为什么要有】两颗按钮的 disabled 只绑 `canRun`（= 不在运行 + 有代码），
 * 点下去到回话之间没有闸：连点 5 次 = 主进程真的起 5 个 IDE 进程 / 写 5 次
 * 导出文件（native-ide 每次调用各 makeRunDir + spawn）。检测按钮早有
 * `detecting` 闸，这两颗漏了。一个 ref 管两颗按钮：它们的重活都在主进程、
 * 互斥着用不会有人觉得别扭（同一瞬间点两个本来就说不清要哪个）。
 */
const opening = ref<null | 'ide' | 'export'>(null)

/**
 * 用该语言配好的本地 IDE 打开当前代码。
 *
 * 【两种开头（v9 起）】该语言配了路径 → 直接打开（老路）；**没配 → 就地
 * 现检现荐**，不让用户先跑一趟设置页。配了但路径失效的（missing），行内
 * 提示里那颗「自动检测」也走同一条推荐流（见 detectIdeAndOpen）。
 *
 * 【失败不抛、不弹窗，走行内提示】三种失败都是日常（没配 / 路径失效 /
 * 启动不了），各自有各的下一步，见上面 ideIssue 的注释。成功才 toast ——
 * 成功没有任何「下一步」，一句回执就够了（和「导出并复制」对称）。
 */
async function openInIde(): Promise<void> {
  if (opening.value !== null) return
  opening.value = 'ide'
  try {
    ideIssue.value = null
    if (settings.config.nativeIdePaths[runner.lang].trim() !== '') {
      await doOpen(runner.lang)
      return
    }
    await detectIdeAndOpen(runner.lang)
  } finally {
    opening.value = null
  }
}

/**
 * 真正发起「打开」并翻译主进程的三种失败。**打开路径的唯一出口** ——
 * 普通打开、现检现荐、选择框选完三条路最后都汇到这里。
 *
 * `recommendedName`：现检现荐**直接选中**时带上被选中程序的名字 ——
 * 成功回执换成点名版（理由见 TOAST.IDE_OPENED_RECOMMENDED 的注释）。
 */
/** 组装送给本地 IDE 打开 / 导出的载荷：单文件照旧，多文件带上入口与全部其余文件（含其他带 main 的源文件） */
function idePayload(lang: LangOfCode): IdeCodePayload {
  if (lang !== runner.lang || runner.files.length <= 1) {
    return { lang, code: runner.code }
  }
  const all = runner.files
  const entry =
    entryFileOf(lang, all, runner.activeFile) ??
    all.find((f) => f.name === runner.activeFile) ??
    all[0]
  const files = all.filter((f) => f !== entry).map((f) => ({ name: f.name, code: f.code }))
  return { lang, code: entry.code, entry: entry.name, files }
}

async function doOpen(lang: LangOfCode, recommendedName?: string): Promise<void> {
  try {
    const r = await window.miai.openInIde(idePayload(lang))
    if (r.ok) {
      // 成功也要清行内提示：现检现荐那条路会在点「打开」时先挂一行「正在帮你找…」
      // （见 detectIdeAndOpen），成功这条分支不把它摘掉的话，打开明明成了，
      // 屏上却还挂着「正在找」—— 探针 2026-10-01 实测拍到的就是这一条。
      ideIssue.value = null
      const msg = r.needsProjectAdd
        ? recommendedName
          ? TOAST.IDE_OPENED_RECOMMENDED_ADD_SOURCES(recommendedName, lang)
          : TOAST.IDE_OPENED_ADD_SOURCES(lang)
        : recommendedName
          ? TOAST.IDE_OPENED_RECOMMENDED(recommendedName, lang)
          : TOAST.IDE_OPENED
      toast(msg, 'success', r.needsProjectAdd ? 6000 : undefined)
    } else if (r.reason === 'unconfigured') {
      ideIssue.value = { text: RUNNER_UI.IDE_UNCONFIGURED, settings: true }
    } else if (r.reason === 'missing') {
      // detail 由主进程填成配置里那个路径 —— 用户要拿它对照自己填过什么
      ideIssue.value = { text: RUNNER_UI.IDE_MISSING(r.detail ?? ''), settings: true }
    } else {
      ideIssue.value = { text: RUNNER_UI.IDE_FAILED(r.detail), settings: false }
    }
  } catch {
    /*
     * 理论上到不了：失败都是正常返回值（见 preload 的注释）。
     * 能进这一支的只有「我们传错了形状」这种自家的错 —— 照实说，
     * 别赖到用户的路径或系统上（同 AI_TEST_UNEXPECTED 的口径）。
     */
    ideIssue.value = { text: RUNNER_UI.IDE_REQUEST_FAILED, settings: false }
  }
}

/**
 * 导出代码到临时文件，并把文件路径复制到剪贴板。
 *
 * 【复制为什么在渲染层做】`clipboard` 只有渲染进程有，主进程那条
 * `runner:export-code` 只写文件（见 preload 注释）。照 `CompareGrid`
 * 的老办法：先 `navigator.clipboard`，不行退回 execCommand ——
 * 但**退回那一步要看返回值**：路径是要拿去用的东西，假装复制成功
 * 比明说失败坏得多（用户会拿着剪贴板里的旧内容去找文件）。
 */
async function exportCode() {
  if (opening.value !== null) return
  opening.value = 'export'
  try {
    ideIssue.value = null
    const r = await window.miai.exportCode(idePayload(runner.lang))
    if (!r.ok) {
      ideIssue.value = { text: RUNNER_UI.EXPORT_FAILED(r.detail), settings: false }
    } else if (await copyPath(r.path)) {
      toast(r.isDir ? TOAST.EXPORT_DIR_COPIED : TOAST.EXPORT_COPIED, 'success')
    } else {
      // 文件写好了、只是没复制成：把路径亮出来让人手抄，别说一句「失败」完事
      ideIssue.value = {
        text: r.isDir ? RUNNER_UI.EXPORTED_DIR_PATH(r.path) : RUNNER_UI.EXPORTED_PATH(r.path),
        settings: false
      }
    }
  } catch {
    ideIssue.value = { text: RUNNER_UI.EXPORT_FAILED(), settings: false }
  } finally {
    opening.value = null
  }
}

/** 复制一段文本，**如实返回成没成**（execCommand 的返回值也算数） */
async function copyPath(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    /* 继续走下面的兜底 */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

/**
 * 该语言没配程序（或路径失效）时的**就地现检现荐**：检完按 planIdeChoice 分派。
 *
 * 【为什么"直接选最优"】主人 2026-10-01 验收拍板：不知情的用户碰上一半语言
 * 乱码会以为卡 bug —— 选最优 → 落盘 → 打开一条龙，按一下就把事办完；
 * 只有真分不出高下（平手 / 全不合适还有得挑）才摆选择框。判定口径与设置页
 * 共用 `lib/ide-detect.ts`，两处的差别只在「找到之后干什么」。
 *
 * 【先给一行「正在找」】扫描要一两秒 —— 静悄悄的两秒会被当成卡死了。
 */
const detecting = ref(false)
const pickerOpen = ref(false)
const pickerList = ref<IdeCandidate[]>([])
/** 选择框是替哪门语言开的 —— 关框再选那下 runner.lang 可能已经换了，别现读 */
const pickerLang = ref<LangOfCode>('c')
const pickerHint = ref<IdePickHint>('tie')
const pickerRecommended = ref<string | null>(null)

async function detectIdeAndOpen(lang: LangOfCode): Promise<void> {
  if (detecting.value) return
  detecting.value = true
  ideIssue.value = { text: RUNNER_UI.IDE_AUTO_LOOKING, settings: false }
  try {
    const plan = planIdeChoice(lang, await detectIdeOnce())
    if (plan.kind === 'choose') {
      await applyIdeAndOpen(lang, plan.candidate.path, plan.candidate.name)
    } else if (plan.kind === 'pick') {
      // 摆选择框前把「正在找」清掉 —— 用户在框里挑多久，行内都不该还挂着那句话
      ideIssue.value = null
      pickerLang.value = lang
      pickerList.value = plan.candidates
      pickerHint.value = plan.hint
      pickerRecommended.value = plan.recommendedPath
      pickerOpen.value = true
    } else if (plan.kind === 'none') {
      ideIssue.value = { text: RUNNER_UI.IDE_DETECT_NONE_FOR_LANG(lang), settings: true }
    } else {
      ideIssue.value = { text: RUNNER_UI.IDE_DETECT_FAILED, settings: true }
    }
  } finally {
    detecting.value = false
  }
}

/**
 * 检测选中后：先存路径，**等它真的落盘**，再照常走一次「打开」。
 *
 * 【为什么必须 await setIdePath 再打开】exe 是主进程从 `readConfig()`
 * **现读**的（安全边界，见 preload 注释）——落盘只要还没到，主进程读到的
 * 就还是空路径，这一次打开必然报回「没配置」，用户看到的是「检测成功了，
 * 但它说我没配置」，比不检测还迷惑。
 */
async function applyIdeAndOpen(
  lang: LangOfCode,
  path: string,
  recommendedName?: string
): Promise<void> {
  await settings.setIdePath(lang, path)
  await doOpen(lang, recommendedName)
}

/** 选择框里点了一个（关框由弹窗自己做，见 IdePickerModal） */
function onPickerPick(c: IdeCandidate): void {
  void applyIdeAndOpen(pickerLang.value, c.path)
}

const result = computed(() => runner.lastResult)

/**
 * 「界面该显示什么」全部交给 lib/run-result-view.ts 算——那段是纯函数，
 * 十几种状态组合都由单测钉着（超时不能说成「跑完啦」、环境没装不能
 * 甩系统英文报错、没输出不能留空白）。组件这边只负责摆样子。
 *
 * 递进去的两样东西是讲解卡要用的：**哪门语言的规则**（Java 的报错当然查
 * Java 的规则）和**规则库本体**（跟着内容包一起打进 bundle，离线可用）。
 */
const view = computed(() =>
  runView(result.value, runner.running, {
    lang: runner.lang,
    errorLib: content.bundle.errorLib
  })
)

 
// 只在一次真实运行**失败**、且编辑器里的代码还是那次运行的代码时出现。
// 没结果 / 运行中 / 成功（哪怕 stderr 有字）/ 只有编译告警 / 跑完又改了代码 → DOM 里没有这个按钮。
const aiStore = useAiAssistantStore()
const route = useRoute()
const canAskAi = computed(() => {
  const r = result.value
  if (!r || r.ok || runner.running || !runner.lastRunFp) return false
  if (!view.value.errorCard && !view.value.showStderr) return false
  return runner.projectFp() === runner.lastRunFp
})
/** 错误库文案里的 **强调** / `代码` 记号，进标签前去掉 */
function plain(text: string | undefined): string {
  return (text ?? '').replace(/\*\*|`/g, '').trim()
}
function askAiAboutFailure() {
  if (!canAskAi.value) return
  const card = view.value.errorCard
  const payload = {
    fp: runner.lastRunFp!,
    langLabel: LANG_LABEL[runner.lang],
    code: runner.files.find((f) => f.name === allErrorMarks.value[0]?.file)?.code ?? runner.code,
    errorTitle: plain(card?.title),
    errorText: view.value.showStderr ? view.value.stderr : plain(card?.explain),
    lessonId: route.name === 'lesson' && route.params.id ? String(route.params.id) : null
  }
  const focusInput = () => void nextTick(() => document.querySelector<HTMLTextAreaElement>('.ai-textarea')?.focus())
  // 去哪与右键「问 AI」同一条规则（§5.2）；**不自动发送**
  if (aiStore.returnTarget) {
    void router.push('/ai').then(() => { aiStore.attachRunFailure(payload); focusInput() })
  } else {
    aiStore.attachRunFailure(payload)
    aiStore.isOpen = true
    focusInput()
  }
}

/**
 * 编辑器的把手。只用到 clear —— focus 是给下面那个 watch 用的。
 *
 * 类型手写而不是 `InstanceType<typeof CodeEditor>`：defineExpose 出来的东西
 * 走的是 `ComponentPublicInstance`，泛型推导在这里只会得到一堆 any；
 * 手写两个方法签名，写错了编译器当场就红。
 */
const editor = ref<{
  focus: () => void
  clear: () => void
  revealLine: (n: number) => void
} | null>(null)

/** 这次失败的全部报错位置（docs/43 J2；多文件时带文件名）；取消 / 超时 / 环境问题不标 */
const allErrorMarks = computed<ErrorMark[]>(() => {
  const r = runner.lastResult
  if (!r || r.ok || r.canceled || r.timedOut || r.envIssue) return []
  return errorMarksOf(runner.lang, r.phase, r.stderr)
})
// ---- 多文件（docs/43 J8、docs/45）
const multiFile = computed(() => runner.files.length > 1)
/** 编辑器只标当前文件的；单文件时不按文件名过滤（类名和标签名可能不同） */
const errorMarks = computed<ErrorMark[]>(() =>
  multiFile.value ? allErrorMarks.value.filter((m) => !m.file || m.file === runner.activeFile) : allErrorMarks.value
)
const entryName = computed(() => entryFileOf(runner.lang, runner.files, runner.activeFile)?.name ?? null)
const errorCounts = computed<Record<string, number>>(() => {
  const out: Record<string, number> = {}
  if (multiFile.value) for (const m of allErrorMarks.value) if (m.file) out[m.file] = (out[m.file] ?? 0) + 1
  return out
})
/** 「第 N 行」跳去哪：当前文件还有标记就去那；否则去别的文件的第一处（先切文件） */
const jumpTarget = computed<{ file: string | null; line: number } | null>(() => {
  if (liveErrorLines.value.length) return { file: null, line: liveErrorLines.value[0] }
  const other = multiFile.value ? allErrorMarks.value.find((m) => m.file && m.file !== runner.activeFile && runner.files.some((f) => f.name === m.file)) : undefined
  return other ? { file: other.file ?? null, line: other.line } : null
})
/**
 * 编辑器里选中一段 → 作为「选中 第 a–b 行」标签带给 AI（docs/44 §3，设计稿 36）；取消选中就拿掉。
 * 防抖：拖选过程中不要每一下都换标签。手机端不带。
 */
const SELECTION_TAG_ID = 'sel-editor'
let selTimer: ReturnType<typeof setTimeout> | undefined
function onEditorSelection(sel: { fromLine: number; toLine: number; text: string } | null): void {
  clearTimeout(selTimer)
  selTimer = setTimeout(() => {
    const had = aiStore.contextTags.some((t) => t.id === SELECTION_TAG_ID)
    if (had) aiStore.removeContextTag(SELECTION_TAG_ID)
    if (remote || !sel || !sel.text.trim()) return
    const file = runner.activeFile
    aiStore.addContextTag({
      id: SELECTION_TAG_ID,
      type: 'selection',
      title: AI_ASSISTANT.selectionLines(sel.fromLine, sel.toLine),
      content: `${AI_ASSISTANT.selectionHeader(file, sel.fromLine, sel.toLine)}\n${sel.text}`,
      removable: true
    })
  }, 250)
}

function jumpToError(): void {
  const t = jumpTarget.value
  if (!t) return
  if (t.file) {
    runner.setActiveFile(t.file)
    void nextTick(() => setTimeout(() => editor.value?.revealLine(t.line), 50))
  } else editor.value?.revealLine(t.line)
}
// 换文件：上一个文件的即时报错行作废（新文件挂载时若有标记会重新报上来）
watch(() => [runner.lang, runner.activeFile], () => {
  resetRunDone()
  liveErrorLines.value = []
  onEditorSelection(null)
  // 新文件的编辑器重新挂载，光标在开头；不重置的话状态栏会留着上个文件的行列
  cursor.value = { line: 1, col: 1 }
})
// 离开练习场：选区是这里编辑器里的，别带着去问别的页面的事
onBeforeUnmount(() => {
  clearTimeout(selTimer)
  clearTimeout(runDoneTimer)
  clearTimeout(runWidthTimer)
  aiStore.removeContextTag(SELECTION_TAG_ID)
})
function renameFile(oldName: string, name: string): void {
  runner.renameFile(oldName, name)
  // 附给 AI 的文件改了名，还留在那一组里
  aiStore.extraFiles = aiStore.extraFiles.map((n) => (n === oldName ? name : n))
}

function removeFile(name: string): void {
  const undo = runner.removeFile(name)
  if (undo) toast(RUNNER_UI.fileRemoved(name), 'success', 5000, { label: RUNNER_UI.UNDO, run: undo })
}

/** 输出区正文：运行中跟着输出滚到底 */
const outBodyEl = ref<HTMLElement>()

// ---- 互动运行：终端组件在 RunLiveInput.vue；这里只管外层输出区跟着滚到底
const liveMode = computed(() => runner.running && runner.interactive)
// 输出一长就跟着滚到底
watch(() => runner.liveOutput, () => {
  void nextTick(() => { const el = outBodyEl.value; if (el && liveMode.value) el.scrollTop = el.scrollHeight })
})

function clearCode() {
  editor.value?.clear()
}

/**
 * 跑完了，把焦点还回编辑器。
 *
 * 【为什么是 watch 而不是在点击处理里 await run()】
 * 运行有三条触发路径（工具栏按钮、以后的快捷键、代码里的 intent），
 * 把「还焦点」写在某一条的后面，另外两条就漏了。盯着 running 这个状态，
 * 谁触发的不重要。
 *
 * 【为什么必须 flush: 'post'】
 * 默认的 pre 时机跑在 DOM 更新**之前**，那一刻编辑器还停在
 * contenteditable="false" 上——只读元素 focus() 是无效的，
 * 这一行会静默地什么都不做，看起来就像没写。post 等 DOM 更新完再跑。
 */
watch(
  () => runner.running,
  (now, before) => {
    // 开始跑（false→true）：把上一次 IDE/导出留下的行内提示清掉 ——
    // 它说的是上一个动作的结果，紧跟着输出区就要换这一趟的内容，留着会串台。
    if (now) {
      ideIssue.value = null
      return
    }
    // 只在「刚跑完」那一下动手：本来就没在跑（false→false）不用管
    if (!before) return
    const el = document.activeElement as HTMLElement | null
    const active = el ? { tagName: el.tagName, editable: el.isContentEditable } : null
    if (shouldRestoreFocus(active)) editor.value?.focus()
  },
  { flush: 'post' }
)
</script>

<template>
  <section class="runner-panel" @keydown="onPanelKey">
    <div class="toolbar">
      <div class="tb-row">
        <MiSelect v-model="langModel" :options="LANG_OPTIONS" :disabled="runner.running" :aria-label="RUNNER_UI.LANG_LABEL" />
        <!-- 在终端里直接输入（docs/44 §2）；只有原生模式不能互动，才留着预填输入框 -->
        <MiInput
          v-if="settings.config.nativeRunEnabled && !remote"
          class="tb-stdin"
          v-model="runner.stdin"
          :placeholder="RUNNER_UI.STDIN_PLACEHOLDER"
          :aria-label="RUNNER_UI.STDIN_LABEL"
          :disabled="runner.running"
          width="100%"
        />
        <!-- 「本地 IDE 打开」不跑代码：写成临时文件交给本机程序打开。检测中禁点，连点会叠着扫三遍 -->
        <MiButton
          v-if="!remote"
          class="icon-only"
          variant="ghost"
          icon="external"
          :loading="opening === 'ide'"
          :disabled="!canRun || detecting"
          :title="RUNNER_UI.OPEN_IDE_HINT"
          :aria-label="RUNNER_UI.OPEN_IDE"
          @click="openInIde"
        />
        <MiButton
          v-if="!remote"
          class="icon-only"
          variant="ghost"
          icon="download"
          :loading="opening === 'export'"
          :disabled="!canRun"
          :title="RUNNER_UI.EXPORT_CODE_HINT"
          :aria-label="RUNNER_UI.EXPORT_CODE"
          @click="exportCode"
        />
        <MiButton v-if="runner.running" variant="secondary" icon="stop" @click="runner.cancel()">
          {{ RUNNER_UI.STOP }}
        </MiButton>
        <span v-if="!remote" ref="runBtnWrap" class="run-btn-wrap">
          <MiButton
            class="run-action-btn"
            :class="{
              'is-running mi-shimmer': runBtnState === 'running',
              'is-done': runBtnState === 'done'
            }"
            variant="primary"
            :icon="runBtnState === 'idle' ? 'play' : undefined"
            :loading="runBtnState === 'running'"
            solid-loading
            :disabled="!canRun && !runner.running"
            data-run-state
            :data-state="runBtnState"
            @click="canRun && runner.run({ project: true })"
          >
            <svg
              v-if="runBtnState === 'done'"
              class="run-done-check mi-check-pop"
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path class="mi-check-stroke" pathLength="1" d="M20 6 9 17l-5-5" />
            </svg>
            <Transition name="mi-label-swap" mode="out-in">
              <span :key="runBtnState + ':' + runBtnLabel" class="run-btn-text">{{ runBtnLabel }}</span>
            </Transition>
          </MiButton>
        </span>
        <span v-if="remote" class="remote-note">{{ REMOTE_GATE.DESKTOP_ONLY }}</span>
      </div>
    </div>

    <div class="code-area">
      <div class="code-bar" :class="{ 'has-tabs': !remote }">
        <FileTabs
          v-if="!remote"
          :key="runner.lang"
          class="code-tabs"
          :lang="runner.lang"
          :files="runner.files"
          :active="runner.activeFile"
          :entry="entryName"
          :error-counts="errorCounts"
          :disabled="runner.running"
          @select="runner.setActiveFile"
          @create="runner.addFile"
          @rename="renameFile"
          @remove="removeFile"
        />
        <span v-else class="out-title">{{ RUNNER_UI.CODE_TITLE }}</span>
        <span v-if="runner.savedAt" class="code-saved">{{ RUNNER_UI.AUTOSAVED }}</span>
        <!--
          清空代码。禁而不是藏：这个按钮的位置是固定的，运行时藏起来会让下方
          编辑器整块往上跳一下，主人会以为界面抽了一下。置灰则一眼看出
          「现在不能清」。
        -->
        <button
          type="button"
          class="bar-btn"
          :title="RUNNER_UI.CLEAR_CODE_HINT"
          :disabled="runner.running || runner.code.length === 0"
          @click="clearCode"
        >
          <MiIcon name="eraser" :size="14" />
          <span class="bar-btn-label">{{ RUNNER_UI.CLEAR_CODE }}</span>
        </button>
      </div>
      <div class="editor-slot">
        <!-- 每个文件一个编辑器实例，撤销历史互不串（切文件后按 Ctrl+Z 不会改到别的文件） -->
        <CodeEditor
          :key="`${runner.lang}:${runner.activeFile}`"
          ref="editor"
          v-model="runner.code"
          :lang="runner.lang"
          :readonly="runner.running"
          :error-marks="errorMarks"
          height="100%"
          @error-lines="(lines: number[]) => (liveErrorLines = lines)"
          @cursor="(l: number, c: number) => (cursor = { line: l, col: c })"
          @selection="onEditorSelection"
          @run="runFromKey"
          @stop="stopFromKey"
        />
      </div>
      <div class="status-bar" data-testid="editor-status">
        <span>{{ runner.activeFile }}</span>
        <span>{{ RUNNER_UI.cursorPos(cursor.line, cursor.col) }}</span>
        <span>{{ LANG_LABEL[runner.lang] }}</span>
        <span>UTF-8</span>
        <span class="status-spacer" />
        <span v-if="multiFile && entryName" class="status-hint">{{ RUNNER_UI.entryFile(entryName) }}</span>
        <span v-if="!remote" class="status-hint">{{ RUNNER_UI.KEY_HINT }}</span>
        <button v-if="!remote" type="button" class="status-keys" :aria-expanded="showKeys" data-action="show-keys" @click="showKeys = !showKeys">
          <MiIcon name="info" :size="12" />{{ RUNNER_UI.KEYS_BTN }}
        </button>
        <div v-if="showKeys" class="keys-pop" role="dialog" :aria-label="RUNNER_UI.KEYS_BTN">
          <div v-for="[k, what] in RUNNER_UI.KEYS" :key="k" class="keys-row"><kbd>{{ k }}</kbd><span>{{ what }}</span></div>
        </div>
      </div>
    </div>

    <div class="output" :class="view.tone">
      <div class="out-head">
        <span class="out-title">{{ RUNNER_UI.TERMINAL_TITLE }}</span>
        <!-- 长解释（showMessage）不挤在这一行：这行是单行省略号截断的，
             整段解释塞进来会被切成半句话 -->
        <span v-if="view.statusText && !view.showMessage" class="out-status">
          <span class="dot" />
          <Transition name="mi-label-swap" mode="out-in">
            <span :key="view.statusText" class="out-status-text">{{ view.statusText }}</span>
          </Transition>
          <span v-if="view.showDuration" class="out-time">· {{ RUNNER_UI.duration(view.durationMs) }}</span>
        </span>
        <button
          v-if="jumpTarget"
          type="button"
          class="out-jump"
          data-action="jump-error"
          :title="RUNNER_UI.JUMP_ERROR_HINT"
          @click="jumpToError"
        >
          <MiIcon name="arrow-up" :size="12" />{{ multiFile ? `${jumpTarget.file ?? runner.activeFile} ` : '' }}{{ RUNNER_UI.errorLine(jumpTarget.line) }}
        </button>
        <!-- 只在真有东西可清的时候出现，免得是个点了没反应的死按钮 -->
        <button
          v-if="!runner.running && result"
          type="button"
          class="bar-btn"
          :title="RUNNER_UI.CLEAR_HINT"
          @click="runner.clearResult()"
        >
          {{ RUNNER_UI.CLEAR }}
        </button>
      </div>

      <!--
        输出区右栏：跟着运行状态换表情的小鱼。
        它和正文**并排**而不是浮在正文上面：浮上去的话，输出一长，
        文字就从鱼身上穿过去，看着像界面坏了。并排则永远不会打架。
        seed 用「第几次运行」，所以每跑一次换一张（图池见 lib/mascot.ts）。
      -->
      <div class="out-main">
        <div ref="outBodyEl" class="out-body">
          <!--
            「本地 IDE 打开 / 导出并复制路径」的反馈（未配置 / 路径失效 / 这次没成）。
            摆在**所有状态分支之前**：这两个动作和运行无关（没跑过任何代码也能用），
            反馈若藏在「有结果」那一支里，第一次点的人会什么都看不见。
            成对的 .callout / .callout-action 和下面 envIssue 那对是同一套样式。
          -->
          <div v-if="ideIssue" class="callout">{{ ideIssue.text }}</div>
          <div v-if="ideIssue?.settings" class="callout-action">
            <!--
              「自动检测」摆在「去设置」前面：没配置和路径失效这两档里，
              用户的第一诉求都是「那帮我找到一个啊」—— 就地找比指挥他去
              设置页再找一遍少一次往返（设置页那个按钮是给「专门来配」的人）。
              检测中禁点 + 换字（扫描要一两秒，没回执会挨猛戳）。
            -->
            <MiButton size="sm" variant="secondary" :disabled="detecting" @click="detectIdeAndOpen(runner.lang)">
              {{ detecting ? ACTION.DETECTING : ACTION.AUTO_DETECT }}
            </MiButton>
            <MiButton size="sm" variant="secondary" @click="router.push('/settings')">
              {{ RUNNER_UI.IDE_GO_SETTINGS }}
            </MiButton>
          </div>

          <!-- 还没跑过 -->
          <div v-if="view.phase === 'idle'" class="hint">
            <div class="hint-main">{{ RUNNER_UI.IDLE }}</div>
          </div>

          <!-- 正在跑（互动）：输出边到边显示，末尾就是输入处 -->
          <RunLiveInput v-else-if="view.phase === 'running' && liveMode" />

          <!-- 正在跑 -->
          <div v-else-if="view.phase === 'running'" class="hint running">
            <!-- `mi-motion-keep` 挂在 `<i>` 上而不是 `.dots` 上：**动画作用的是 `.dots i`**
                 （见样式里的 `animation: mi-run-bounce ...`），总闸按元素匹配，
                 挂在父元素上放行的就不是同一个东西了。见 styles/motion.css -->
            <span class="dots">
              <i class="mi-motion-keep" /><i class="mi-motion-keep" /><i class="mi-motion-keep" />
            </span>
            <div class="hint-main">{{ RUNNER_UI.RUNNING_HINT }}</div>
          </div>

          <!-- 有结果 -->
          <template v-else>
            <div v-if="view.showMessage" class="callout">{{ view.statusText }}</div>
            <div v-if="view.envIssue" class="callout-action">
              <MiButton size="sm" variant="secondary" @click="router.push('/settings')">
                {{ RUNNER_UI.GO_SETTINGS }}
              </MiButton>
            </div>

            <!--
              报错讲解卡。
              位置在**原始报错上面**：零基础的人看到 `NameError: name 'a' is not defined`
              第一反应是「这什么鬼」，猫咪解释才是他真正需要先读到的东西；
              编译器原文退到下面当证据，想深究的人自然会往下看。

              三段文案都过 `MiRichText` —— 和答题界面（`QuizCodeRun.vue`）用的是
              同一个组件、同一批文案。**两处必须同步改**：错误库里的
              `**强调**` 和 `` `代码` `` 不过这一道就会原样显示成星号和反引号，
              只修一边就会出现"练习场里是粗体、答题界面里不是"。
            -->
            <Transition name="mi-err-card" appear>
              <div v-if="view.errorCard" :key="view.errorCard.title + ':' + view.stderr" class="err-card mi-err-stagger">
                <div class="err-card-top">
                  <div class="ec-tag">{{ view.errorCard.tag }}</div>
                  <button v-if="canAskAi" type="button" class="ask-ai-btn" @click="askAiAboutFailure">
                    <svg class="ask-ai-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                    </svg>
                    <span>{{ AI_ASSISTANT.ASK_ABOUT_ERROR }}</span>
                  </button>
                </div>
                <div class="ec-title"><MiRichText :text="view.errorCard.title" /></div>
                <div v-if="runner.lastMistake && runner.lastMistake.count > 1" class="ec-repeat">
                  <span>{{ RUNNER_UI.mistakeRepeat(runner.lastMistake.count, runner.lastMistake.name) }}</span>
                  <RouterLink :to="{ path: '/review/mistakes', query: { open: runner.lastMistake.id } }">{{ RUNNER_UI.MISTAKE_HISTORY }}</RouterLink>
                </div>
                <div class="ec-explain"><MiRichText :text="view.errorCard.explain" /></div>
                <div class="ec-fix">
                  <span class="ec-fix-label">{{ ERROR_UI.FIX_LABEL }}</span>
                  <MiRichText :text="view.errorCard.fixHint" />
                </div>
              </div>
            </Transition>

            <!--
              编译过了、编译器却仍说的话（-Wall 的告警）。
              摆在 stdout **前面**，因为它按时间就发生在前面：翻译官喵先嘀咕，
              程序才开始跑。摆在后面会让人读成"跑完才出的问题"。
              它和 stdout 是两条通道，绝不并成一条：stdout 是判分依据，
              掺一行告警就会变成"写对了却判错"。
            -->
            <div v-if="view.showCompileWarnings" class="warn-card">
              <div class="wc-title">{{ RUNNER_UI.COMPILE_WARNED }}</div>
              <pre class="wc-body">{{ view.compileWarnings }}</pre>
            </div>

            <pre v-if="view.stdout" class="out-text">{{ view.stdout }}</pre>
            <div v-if="canAskAi && !view.errorCard" class="ask-ai-row">
              <button type="button" class="ask-ai-btn" @click="askAiAboutFailure">
                <svg class="ask-ai-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
                <span>{{ AI_ASSISTANT.ASK_ABOUT_ERROR }}</span>
              </button>
            </div>
            <pre v-if="view.showStderr" class="out-text err">{{ view.stderr }}</pre>
            <!-- 原生模式那一趟：把「刚才到底是谁跑的」写在明面上。
                 放在输出的**下面**：它是这一趟的注脚（谁跑的），
                 不是结果本身（跑出了什么）；摆上面会先抢走注意力。 -->
            <div v-if="view.nativeLine" class="note">{{ view.nativeLine }}</div>
            <div v-if="view.truncated" class="note">{{ RUNNER_UI.TRUNCATED }}</div>
            <div v-if="view.showNoOutput" class="hint">
              <div class="hint-main">{{ RUNNER_UI.NO_OUTPUT }}</div>
            </div>
          </template>
        </div>


      </div>
    </div>

    <!--
      面板底部的常驻小鱼（2026-09-19 新增）。

      【为什么在这儿，而不是填进输出框右边那块空】
      输出框右边那条鱼（`.out-side` 上面那条）的「摆不摆、摆哪张」由
      `run-result-view.ts` 的 `mascotPose` **独家**说了算，而它的定义里写死了
      「还没跑过就**不摆鱼**」—— 理由是空输出区里多一条鱼会被当成输出内容。
      这一格早先想填进去，撞上那条决定，于是挪到**面板最底下**：
      它不属于输出框，不进 `runView()` 的判据，`mascotPose` 说不说话都跟它无关。
      **判据仍然只有一处** —— 输出区摆不摆鱼问 `mascotPose`，这一条永远在这儿。

      【为什么是 `think` 而不是别的姿态】
      这一格**不随任何状态变**，所以它的姿态不能被读成一种状态：
        `busy`/`yay`/`soothe` 是运行三态的专用面孔，放这儿等于伪装成状态；
        `remind` 会读成「下面还有一条待办」；`expect` 读成「有个入口在等你点」。
      `think`（歪头思考）不承诺任何事，正合「你写、我看」这个位置。

      【为什么在最底下而不是跟着工具条】见下面 .panel-foot 那段注释。
    -->


    <!-- 检测到多个（或全不合适）时的选择框（关框由弹窗自己发 update:visible，见该组件注释） -->
    <IdePickerModal
      :visible="pickerOpen"
      :candidates="pickerList"
      :lang="pickerLang"
      :hint="pickerHint"
      :recommended-path="pickerRecommended"
      @update:visible="pickerOpen = $event"
      @pick="onPickerPick"
    />
  </section>
</template>

<style scoped>
.runner-panel {
  display: flex;
  flex-direction: column;
  gap: var(--mi-sp-3);
  height: 100%;
  min-height: 0;
}

/* ── 工具条 ── */
.toolbar {
  display: flex;
  flex-direction: column;
  gap: var(--mi-sp-2);
  flex-shrink: 0;
}
.tb-row {
  display: flex;
  align-items: center;
  gap: var(--mi-sp-2);
}
.run-btn-wrap {
  display: inline-flex;
  flex-shrink: 0;
}
.run-action-btn {
  transition:
    width 200ms var(--mi-ease-out),
    background-color 180ms var(--mi-ease-out),
    border-color 180ms var(--mi-ease-out),
    color 180ms var(--mi-ease-out);
}
.run-done-check {
  flex-shrink: 0;
}
.run-btn-text {
  display: inline-block;
  white-space: nowrap;
}

/* ── 代码区（抬头条 + 编辑器，合起来当一个框）── */
.code-area {
  flex: 1.3;
  min-height: 160px;
  /* min-height:0 不能省：flex 子项默认 min-height:auto，
     内容高了会把整个面板顶出去，输出区被挤没 */
  display: flex;
  flex-direction: column;
}

/*
 * 代码抬头条：左边「代码」两个字，右边「清空代码」。
 * 和下面的编辑器**拼成一个框**：这条只画上、左、右三边，下边留给编辑器自己，
 * 圆角也只圆上面两个角。否则两个各自完整的框叠在一起，中间会多出一条双线。
 */
.code-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: var(--mi-sp-2);
  padding: 3px var(--mi-sp-2) 3px var(--mi-sp-3);
  border: 1px solid var(--mi-border);
  border-bottom: none;
  border-radius: var(--mi-radius-sm) var(--mi-radius-sm) 0 0;
  background: var(--mi-card);
  font-size: var(--mi-fs-caption);
}

.code-tabs { flex: 1 1 auto; min-width: 0; }
/* 标签栏贴边（设计稿 32）：去掉代码栏的内边距和白底，标签栏自己的底线不再重复 */
.code-bar.has-tabs { align-items: stretch; padding: 0 var(--mi-sp-2) 0 0; background: var(--mi-blue-light); }
.code-bar.has-tabs > :not(.code-tabs) { align-self: center; }
.code-bar.has-tabs :deep(.jft-bar) { border-bottom: none; }
.code-saved { flex-shrink: 0; color: var(--mi-text-3); font-size: var(--mi-fs-caption); }
.status-bar { position: relative; display: flex; align-items: center; gap: var(--mi-sp-3); padding: 4px var(--mi-sp-3); border-top: 1px solid var(--mi-border); background: var(--mi-bg); color: var(--mi-text-2); font-size: var(--mi-fs-caption); }
.status-spacer { flex: 1 1 auto; }
.status-hint { color: var(--mi-text-3); }
.status-keys { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border: 1px solid var(--mi-border); border-radius: 6px; background: transparent; color: var(--mi-text-2); font: inherit; cursor: pointer; }
.status-keys:hover, .status-keys[aria-expanded='true'] { background: var(--mi-blue-light); color: var(--mi-text); }
.keys-pop { position: absolute; right: var(--mi-sp-3); bottom: calc(100% + 6px); z-index: 20; display: grid; gap: 4px; min-width: 260px; padding: var(--mi-sp-3); border: 1px solid var(--mi-border); border-radius: 10px; background: var(--mi-card); box-shadow: var(--mi-shadow-lg); }
.keys-row { display: flex; align-items: center; justify-content: space-between; gap: var(--mi-sp-4); color: var(--mi-text); }
.keys-row kbd { padding: 0 6px; border: 1px solid var(--mi-border); border-radius: 4px; font: var(--mi-fs-caption) var(--mi-font-family); color: var(--mi-text-2); white-space: nowrap; }
.editor-slot {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.editor-slot > * {
  flex: 1;
  min-height: 0;
}
/* 上面那块已经给过圆角了，这里抹平，两边才接得上 */
.editor-slot :deep(.mi-code-editor) {
  border-top-left-radius: 0;
  border-top-right-radius: 0;
}

/* ── 输出区 ── */
.output {
  flex: 1;
  min-height: 120px;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--mi-border);
  border-radius: var(--mi-radius-sm);
  background: var(--mi-card);
  overflow: hidden;
}
.out-head {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: var(--mi-sp-2);
  padding: var(--mi-sp-2) var(--mi-sp-3);
  border-bottom: 1px solid var(--mi-border);
  font-size: var(--mi-fs-caption);
}
.out-title {
  color: var(--mi-text-3);
}
.out-status {
  display: flex;
  align-items: center;
  gap: var(--mi-sp-1);
  margin-left: auto;
  min-width: 0;
}
.out-status-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 42ch;
}
.out-jump { display: inline-flex; align-items: center; gap: 3px; margin-left: var(--mi-sp-2); padding: 1px 10px; border: 1px solid var(--mi-error-deep); border-radius: 999px; background: var(--mi-error-fill); color: var(--mi-error-deep); font: 500 var(--mi-fs-label) var(--mi-font-family); cursor: pointer; }
.out-jump:hover { background: color-mix(in srgb, var(--mi-error-deep) 12%, var(--mi-error-fill)); }
.out-time {
  color: var(--mi-text-3);
  flex-shrink: 0;
}

/* 两个抬头条上共用的小按钮：代码区那个「清空代码」、输出区那个「清空」 */
.bar-btn {
  flex-shrink: 0;
  padding: 2px var(--mi-sp-2);
  border: 1px solid var(--mi-border);
  border-radius: var(--mi-radius-sm);
  background: transparent;
  color: var(--mi-text-3);
  font-family: var(--mi-font-family);
  font-size: var(--mi-fs-caption);
  cursor: var(--mi-cursor, pointer);
}
/*
 * 悬停效果要排除禁用态。少了 :not(:disabled)，鼠标扫过一个灰按钮
 * 它照样亮成蓝色 —— 看起来能点，点下去没反应，是最典型的「界面骗人」。
 */
.bar-btn:not(:disabled):hover {
  border-color: var(--mi-blue-deep);
  color: var(--mi-blue-ink);
}
.bar-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

/*
 * 把抬头条最后那个按钮推到最右边。
 * 有状态文字时不能推：状态文字自己带 margin-left:auto，两个 auto 会把空白
 * **平分**，状态文字就飘到中间去了。所以那时把按钮的 auto 撤掉，
 * 让状态文字一个人把整段空白吃掉、顺带把按钮顶到最右。
 * 两条规则同权重，靠书写顺序分胜负 —— 下面那条必须写在后面。
 */
.out-title ~ .bar-btn {
  margin-left: auto;
}
.out-status ~ .bar-btn {
  margin-left: 0;
}
.dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}
/* 那三个小圆点（background: currentColor）+ 状态字，一并并进功能色深档。
   原来是另写的一套绿红黄，和 --mi-success/error/warn 对不上，且都不达标。 */
.ok .out-status {
  color: var(--mi-success-deep);
}
.bad .out-status {
  color: var(--mi-error-deep);
}
.warn .out-status {
  color: var(--mi-warn-deep);
}

/* 正文滚动区 + 右边那条鱼。滚动条只归正文那一格，鱼不跟着往上滚走 */
.out-main {
  flex: 1;
  min-height: 0;
  display: flex;
}
.out-body {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: var(--mi-sp-3) var(--mi-sp-3);
  font-family: var(--mi-code);
  font-size: var(--mi-fs-label);
  line-height: 1.6;
}
.out-side {
  flex-shrink: 0;
  /* 上边距和 .out-body 的 padding-top 对齐，鱼顶就和第一行文字齐平 */
  padding: var(--mi-sp-3) var(--mi-sp-3) 0 0;
}

/*
 * 面板最底下那条常驻小鱼（2026-09-19 新增）。
 *
 * 【为什么不跟工具条挤一行，非要单独占一条】
 * 工具条那两行是「选语言 / 填输入 / 点运行」，每一个都是**操作**。
 * 把鱼塞进去，它就会落在一排控件的正中间 —— 用户的视线在那儿是找按钮的，
 * 一个不响应点击的形象混在里面，最轻是多余，最重是让人去点它。
 * 独占最后一条，它和上面所有可点的东西之间隔着整块输出框，没有任何歧义。
 *
 * 【⚠️ 为什么靠左，不靠右 —— 靠右会撞上缩放控件】
 * 第一版写的是 `justify-content: flex-end`（靠右），想法是让它和输出框里
 * 那条状态鱼（`.out-side`，右边距 12px）的右缘落在同一条竖线上，看着整齐。
 * **实测撞车了**：`.zoom-ctl`（正文缩放控件，我上一轮做的）是
 * `position: absolute; right: 14px; bottom: 14px; z-index: 50`，实测矩形
 * x 936~1172 / y 698~730；而靠右的鱼在 x 1066~1114 / y 672~720 ——
 * **横竖都有交叠，缩放控件把鱼下半截 22px 整个盖住**。
 * 这不是「谁压谁」的问题（z-index 50 当然赢），是那个角落**本来就属于它**：
 * 鱼放那儿只有被遮住这一种结局。
 * 靠左之后鱼的 x 是 238 起，离 936 有一大截，这个冲突从根上没有了。
 *
 * 【为什么靠左反而是更好的落点】
 * `padding-left: 12px` 是照着 `.out-body` 的 `padding: 10px 12px` 写的 ——
 * 鱼的左缘正好和输出框里正文的左缘对齐，读作「这一栏的字从这里开始，我站这儿看着」。
 *
 * 【它要花掉多少高度 —— 这是这次改动的真实代价，实测过】
 * 鱼的 S 档是 48px，`.runner-panel` 的 `gap: 10px` 再算一条，共 **58px**。
 * 同一页面、同一时刻、只把那一条 `display:none` 再量一次：
 *   代码区 271 → 238（**−33px**）  输出框 209 → 184（**−25px**）  面板总高不变
 * 两个框各自的 `min-height`（160 / 120）是兜底：窗口压到最矮时先到底的是它们。
 * 实测 1200×780 下面板溢出=false、页面纵向溢出=false。
 *
 * 【为什么这一条自己也 `flex-shrink: 0`】
 * 不写的话它默认可以缩，而它里面的 `.mi-mascot` 是**缩不了**的（组件契约）。
 * 一旦这一格被压到 48px 以下，鱼就会从格子里探出来，压到底下别的东西上 ——
 * 缩了一条却什么也没省下，只是把溢出从「整条少一点」换成「鱼戳出去」。
 * 所以让它硬气地占住 48px：真要挤不下，宁可上面两个框先到底。
 */
.panel-foot {
  flex-shrink: 0;
  display: flex;
  justify-content: flex-start;
  padding-left: var(--mi-sp-3);
}

.out-text {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--mi-text);
}
/* 报错用红字但不用刺眼的纯红，和整体柔和调子一致 */
.out-text.err {
  color: var(--mi-error-deep);
}
.out-text + .out-text {
  margin-top: var(--mi-sp-2);
}

.callout {
  margin-bottom: var(--mi-sp-2);
  padding: var(--mi-sp-2) var(--mi-sp-3);
  border-radius: var(--mi-radius-sm);
  border-left: 4px solid var(--mi-blue-deep);
  background: var(--mi-blue-light);
  color: var(--mi-text);
  font-family: var(--mi-font-family);
  font-size: var(--mi-fs-label);
  line-height: 1.7;
  white-space: pre-wrap;
}
.callout-action {
  /* 一行里可能摆两颗按钮（IDE 那档：自动检测 + 去设置），
     用 flex 排而不是让 inline 空白决定间距 */
  display: flex;
  gap: var(--mi-sp-2);
  margin-bottom: var(--mi-sp-2);
}

/* ── 报错讲解卡（M5-04）──
   和 .callout 有意区分开：callout 是主进程给的一行提示，这张卡是**成段的教学内容**，
   会比它长得多。所以用卡片（有边、有底色、有标题层级），不用左侧色条那种
   「一句话提示」的样子 —— 视觉上就告诉用户「这段值得读」。 */
/* 「带上代码和报错问 AI」：更醒目的按钮形式，带线性图标，高度>=32px，清晰焦点态 */
.ask-ai-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--mi-sp-2);
  min-height: 32px;
  padding: var(--mi-sp-1) var(--mi-sp-3);
  border-radius: var(--mi-radius-sm);
  border: 1px solid var(--mi-border);
  background: var(--mi-blue-light);
  color: var(--mi-blue-ink, var(--mi-blue-deep));
  font: inherit;
  font-size: var(--mi-fs-label);
  font-weight: 500;
  cursor: pointer;
  transition: background var(--mi-dur-fast) var(--mi-ease), border-color var(--mi-dur-fast) var(--mi-ease);
  white-space: nowrap;
}
.ask-ai-btn:hover {
  background: var(--mi-blue);
  border-color: var(--mi-blue-deep);
}
.ask-ai-btn:focus-visible {
  outline: 2px solid var(--mi-blue-deep);
  outline-offset: 2px;
}
.ask-ai-btn:focus:not(:focus-visible) {
  outline: none;
}
.ask-ai-icon {
  flex-shrink: 0;
}
.err-card-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--mi-sp-2);
  flex-wrap: wrap;
  margin-bottom: var(--mi-sp-1);
}
.ask-ai-row {
  display: flex;
  justify-content: flex-end;
  margin: var(--mi-sp-2) 0;
}

.err-card {
  margin-bottom: var(--mi-sp-3);
  padding: var(--mi-sp-3) var(--mi-sp-3);
  border-radius: var(--mi-radius);
  border: 1px solid var(--mi-border);
  border-left: 4px solid var(--mi-blue-deep);
  background: var(--mi-card);
  color: var(--mi-text);
  font-family: var(--mi-font-family);
  font-size: var(--mi-fs-label);
  line-height: 1.75;
}
.ec-tag {
  margin-bottom: var(--mi-sp-1);
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-3);
}
.ec-repeat { display: flex; justify-content: space-between; gap: var(--mi-sp-3); margin: var(--mi-sp-2) 0; padding: var(--mi-sp-2) var(--mi-sp-3); border-radius: var(--mi-radius-sm); background: var(--mi-blue-light); font-size: var(--mi-fs-label); }
.ec-repeat a { flex-shrink: 0; color: var(--mi-blue-ink); }
.ec-title {
  font-weight: 500;
  font-size: var(--mi-fs-body);
}
.ec-explain {
  margin-top: var(--mi-sp-1);
  color: var(--mi-text);
  /* 规则文案里用 \n 分段（json 里写的），这里要让它真的换行 */
  white-space: pre-wrap;
}
.ec-fix {
  margin-top: var(--mi-sp-2);
  padding-top: var(--mi-sp-2);
  border-top: 1px dashed var(--mi-border);
  color: var(--mi-text-2);
  white-space: pre-wrap;
}
.ec-fix-label {
  display: inline-block;
  margin-right: var(--mi-sp-2);
  padding: 0 var(--mi-sp-2);
  border-radius: var(--mi-radius-sm);
  background: var(--mi-blue-light);
  color: var(--mi-blue-ink);
  font-size: var(--mi-fs-caption);
}

.note {
  margin-top: var(--mi-sp-2);
  padding: var(--mi-sp-2) var(--mi-sp-3);
  border-radius: var(--mi-radius-sm);
  background: color-mix(in srgb, var(--mi-warn) 30%, transparent);
  color: var(--mi-warn-deep);
  font-family: var(--mi-font-family);
  font-size: var(--mi-fs-caption);
}

/*
 * 编译告警块。
 * 刻意**不用** .err-card 那套红/蓝描边——它要传达的第一件事是
 * 「这段代码能跑」，一描成报错色，学员就以为又错了。
 * 用暖黄这条"提醒"色，和 .note 同族但更显眼（它有原文要贴）。
 */
.warn-card {
  margin-bottom: var(--mi-sp-3);
  padding: var(--mi-sp-2) var(--mi-sp-3);
  border-radius: var(--mi-radius);
  border: 1px solid color-mix(in srgb, var(--mi-warn) 45%, var(--mi-border));
  border-left: 4px solid var(--mi-warn-deep);
  background: color-mix(in srgb, var(--mi-warn) 14%, var(--mi-card));
  font-family: var(--mi-font-family);
}
.wc-title {
  font-size: var(--mi-fs-label);
  line-height: 1.7;
  color: var(--mi-warn-deep);
}
.wc-body {
  margin: var(--mi-sp-2) 0 0;
  padding: 0;
  font-family: var(--mi-code);
  font-size: var(--mi-fs-caption);
  line-height: 1.6;
  color: var(--mi-text-2);
  /* 编译器原话一行可能很长，要能换行，不能撑破卡片 */
  white-space: pre-wrap;
  word-break: break-word;
}

/* ── 空白 / 运行中提示 ── */
.hint {
  font-family: var(--mi-font-family);
  color: var(--mi-text-3);
  text-align: center;
  padding: var(--mi-sp-4) 0;
}
.hint-main {
  font-size: var(--mi-fs-label);
  color: var(--mi-text-2);
}
.hint-sub {
  margin-top: var(--mi-sp-1);
  font-size: var(--mi-fs-caption);
}

.running .hint-main {
  color: var(--mi-blue-ink);
}
.dots {
  display: inline-flex;
  gap: var(--mi-sp-1);
  margin-bottom: var(--mi-sp-2);
}
.dots i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--mi-blue-deep);
  animation: mi-run-bounce 1.1s infinite ease-in-out;
}
.dots i:nth-child(2) {
  animation-delay: 0.15s;
}
.dots i:nth-child(3) {
  animation-delay: 0.3s;
}
@keyframes mi-run-bounce {
  0%,
  70%,
  100% {
    transform: translateY(0);
    opacity: 0.35;
  }
  35% {
    transform: translateY(-6px);
    opacity: 1;
  }
}
.tb-stdin { flex: 1; min-width: 120px; }
.tb-row { flex-wrap: wrap; }
.bar-btn:has(.bar-btn-label) { display: inline-flex; align-items: center; gap: var(--mi-sp-1); }
</style>
