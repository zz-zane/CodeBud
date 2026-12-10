<script setup lang="ts">
/**
 * 六级生词本（2026-11-24 重做，调研见 Codex research-vocab-todo.md）：
 * - 列表：按加入日分组，一行 = 词 + 音标 + 一行释义 + 出处；点开看原句（词标亮）、完整释义和操作。
 * - 闪卡：?review=1 进入（2026-12 重做，设计稿 docs/33-ui/flashcard-17~20）。FSRS 排程（shared/vocab-fsrs.ts），
 *   四档自评、学习步骤本轮重现、每日上限、撤回、结算页。
 * 删除走 toast 撤销，不弹确认。
 * 模板根节点只能是单个元素（v-if / v-else 二选一），根层不要写 HTML 注释：开发模式保留注释，
 * 根会变成片段，<Transition mode="out-in"> 卡在离场，之后所有页面空白（2026-11-24 用户实测）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useCet6VocabStore } from '../stores/cet6-vocab'
import { toast } from '../components/base/toast'
import { CET6 } from '../lib/copy'
import { today } from '../lib/day-clock'
import { relativeDayLabel } from '../../../shared/today'
import {
  cardFace, classifyText, isVocabDue, validateSelection, vocabKey, VOCAB_DIRECTIONS, VOCAB_GRADES,
  type Cet6Gloss, type VocabDirection, type Cet6LookupFail, type Cet6VocabEntry, type Cet6VocabGrade, type Cet6VocabReview
} from '../../../shared/cet6-vocab'
import {
  estimateVocabMinutes, forecastVocabDue, isShortStep, planVocabQueue, previewVocabDue, recommendDailyNew, VOCAB_DAILY, VOCAB_MAX_REPEATS
} from '../../../shared/vocab-fsrs'
import { parseDateKey, shiftDateKey } from '../../../shared/dates'
import { useProgressStore } from '../stores/progress'
import MiIcon from '../components/base/MiIcon.vue'
import MiSelect from '../components/base/MiSelect.vue'
import MiButton from '../components/base/MiButton.vue'
import Cet6GlossBody from '../components/cet6/Cet6GlossBody.vue'
import MiTabs from '../components/base/MiTabs.vue'
import { ensureEnglishVoice, hasEnglishVoice, speakEnglish, stopSpeaking } from '../lib/speak-en'

type Filter = 'all' | 'due' | 'word' | 'sentence' | 'mastered'
const FILTERS: Filter[] = ['all', 'due', 'word', 'sentence', 'mastered']

const route = useRoute()
const router = useRouter()
const vocab = useCet6VocabStore()

const filter = ref<Filter>('all')
const exam = ref('')
const query = ref('')
const open = ref<string | null>(null)
const mountedIds = ref<Record<string, boolean>>({})
watch(open, (id) => { if (id) mountedIds.value[id] = true }, { immediate: true })
const busy = ref<Set<string>>(new Set())

onMounted(() => void vocab.load())
onBeforeUnmount(() => void vocab.flushPending())

/** 待复习 = 背过且按记忆曲线到期；从没背过的是新词，不算待复习（与今日计划同口径） */
const isDueReview = (e: Cet6VocabEntry): boolean => !!e.review && isVocabDue(e, today.value)
const due = computed(() => vocab.entries.filter(isDueReview))

function glossText(e: Cet6VocabEntry): string {
  const g = e.gloss
  return g ? [g.meaning, g.translation, ...g.collocations, ...g.structure].join(' ') : ''
}
/** 列表里那一行释义：词取 meaning，句子取 translation */
function shortGloss(e: Cet6VocabEntry): string {
  const g = e.gloss
  return g ? (e.kind === 'word' ? g.meaning || g.translation : g.translation || g.meaning) : ''
}

const examOptions = computed(() => {
  const ids = [...new Set(vocab.entries.map((e) => e.source?.examId).filter((x): x is string => !!x))].sort().reverse()
  return [{ label: CET6.VOCAB_EXAM_ALL, value: '' }, ...ids.map((id) => ({ label: examLabel(id), value: id }))]
})

const LIST_STEP = 80
const visibleLimit = ref(LIST_STEP)
const entryById = computed(() => new Map(vocab.entries.map((e) => [e.id, e])))
const searchMeta = computed(() => {
  const map = new Map<string, { hay: string; key: string }>()
  for (const e of vocab.entries) {
    map.set(e.id, { hay: `${e.text}\n${glossText(e)}\n${e.context}`.toLowerCase(), key: vocabKey(e.text) })
  }
  return map
})

const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  const idx = searchMeta.value
  return vocab.entries.filter((e) => {
    if (filter.value === 'due' && !isDueReview(e)) return false
    if (filter.value === 'word' && e.kind !== 'word') return false
    if (filter.value === 'sentence' && e.kind !== 'sentence') return false
    if (filter.value === 'mastered' && !e.mastered) return false
    if (exam.value && e.source?.examId !== exam.value) return false
    return !q || (idx.get(e.id)?.hay.includes(q) ?? false)
  })
})
watch([filter, exam, query], () => { visibleLimit.value = LIST_STEP })

/** 按加入日分组（条目本来就按加入时间倒序）；大词本分批渲染，避免一次挂数千行卡住界面 */
const groups = computed(() => {
  const out: Array<{ label: string; items: Cet6VocabEntry[] }> = []
  for (const e of shown.value.slice(0, visibleLimit.value)) {
    const label = relativeDayLabel(e.addedAt, today.value)
    const last = out[out.length - 1]
    if (last && last.label === label) last.items.push(e)
    else out.push({ label, items: [e] })
  }
  return out
})

function filterCount(f: Filter): number | null {
  if (f === 'all') return vocab.entries.length
  if (f === 'due') return due.value.length
  return null
}

/** 所在句拆成 前 / 原文 / 后；找不到原文就整句当前文 */
function splitContext(e: Cet6VocabEntry): [string, string, string] {
  const at = e.context.toLowerCase().indexOf(e.text.toLowerCase())
  if (at < 0) return [e.context, '', '']
  return [e.context.slice(0, at), e.context.slice(at, at + e.text.length), e.context.slice(at + e.text.length)]
}

function examLabel(id: string): string {
  return CET6.vocabSource(Number(id.slice(0, 4)), Number(id.slice(5, 7)), Number(id.slice(8)), '').replace(/\s*·\s*$/, '')
}
function sourceLabel(e: Cet6VocabEntry): string {
  const s = e.source
  if (!s) return ''
  const part = (CET6.PART_ZH as Record<string, string>)[s.sectionType] ?? ''
  return CET6.vocabSource(Number(s.examId.slice(0, 4)), Number(s.examId.slice(5, 7)), Number(s.examId.slice(8)), part)
}

function openSource(e: Cet6VocabEntry): void {
  if (e.source) void router.push({ path: `/${e.source.level ?? 'cet6'}/${e.source.examId}`, query: { section: e.source.sectionType } })
}

async function lookup(e: Cet6VocabEntry): Promise<void> {
  if (busy.value.has(e.id)) return
  busy.value = new Set(busy.value).add(e.id)
  const res = await vocab.lookup({ text: e.text, context: e.context, source: e.source })
  const next = new Set(busy.value)
  next.delete(e.id)
  busy.value = next
  if (!res.ok) toast(CET6.LOOKUP_FAIL[res.reason], 'warn')
}

/** 旧释义（2026-12 之前查的）没有例句和相似单词 */
function glossIncomplete(e: Cet6VocabEntry): boolean {
  return !e.gloss || (e.kind === 'word' && e.gloss.examples.length === 0)
}

// 一次补全全部旧释义：逐条查（并发会撞 AI 限流），Key / 网络问题直接停，单条坏响应跳过
const incomplete = computed(() => vocab.entries.filter(glossIncomplete))
const fill = ref<{ done: number; total: number } | null>(null)
async function fillAll(): Promise<void> {
  if (fill.value) return
  const ids = incomplete.value.map((e) => e.id)
  fill.value = { done: 0, total: ids.length }
  let failed = 0
  for (const id of ids) {
    if (unmounted) break // 离开生词本就停，不在后台继续耗 AI 额度
    const e = vocab.entries.find((x) => x.id === id)
    if (e && glossIncomplete(e)) {
      const res = await vocab.lookup({ text: e.text, context: e.context, source: e.source })
      if (!res.ok && res.reason !== 'bad-response') {
        toast(CET6.LOOKUP_FAIL[res.reason], 'warn')
        break
      }
      if (!res.ok) failed++
    }
    fill.value = { done: fill.value.done + 1, total: ids.length }
  }
  if (failed) toast(CET6.vocabFillSkipped(failed), 'warn')
  fill.value = null
}

// ---------------------------------------------------------------- 显示方式：默认遮住中文，点一下单条显示

type Mode = 'mask' | 'both' | 'zh'
const MODES: Mode[] = ['mask', 'both', 'zh']
const MODE_KEY = 'miai.cet6-vocab.mode'
function readMode(): Mode {
  try {
    const v = localStorage.getItem(MODE_KEY) as Mode | null
    return v && MODES.includes(v) ? v : 'mask'
  } catch {
    return 'mask'
  }
}
const mode = ref<Mode>(readMode())
// 每条的中文 / 英文各自点一下遮住、再点一下显示；显示方式只定默认状态，切换方式时清空单条的改动
const flipZh = ref<Set<string>>(new Set())
const flipEn = ref<Set<string>>(new Set())
watch(mode, (m) => {
  flipZh.value = new Set()
  flipEn.value = new Set()
  try { localStorage.setItem(MODE_KEY, m) } catch { /* 存不了就只在本次生效 */ }
})
function toggle(side: 'zh' | 'en', id: string): void {
  const set = side === 'zh' ? flipZh : flipEn
  const next = new Set(set.value)
  if (!next.delete(id)) next.add(id)
  set.value = next
}
const hideZh = (e: Cet6VocabEntry): boolean => (mode.value === 'mask') !== flipZh.value.has(e.id)
const hideEn = (e: Cet6VocabEntry): boolean => (mode.value === 'zh') !== flipEn.value.has(e.id)

// ---------------------------------------------------------------- 搜索：本子里有就定位，没有就查 AI

type Remote = { key: string; word: string } & ({ state: 'busy' } | { state: 'ok'; gloss: Cet6Gloss } | { state: 'fail'; reason: Cet6LookupFail })
const remote = ref<Remote | null>(null)
const remoteCache = new Map<string, Cet6Gloss>()
let searchTimer: ReturnType<typeof setTimeout> | undefined

/** 搜索框里是一个英文单词或短语（不是中文、不是句子）才查 AI */
const searchWord = computed(() => {
  const q = validateSelection(query.value)
  return q && !/[一-鿿]/.test(q) && classifyText(q) === 'word' ? q : ''
})
/** 本子里有词包含输入（还在输入前半截）：不自动查 AI，按 Enter 才查 */
const partialHit = computed(() => {
  const k = vocabKey(searchWord.value)
  if (!k) return false
  for (const meta of searchMeta.value.values()) {
    if (meta.key.includes(k) && meta.key !== k) return true
  }
  return false
})

watch(query, () => {
  clearTimeout(searchTimer)
  if (!searchWord.value) remote.value = null
  else searchTimer = setTimeout(() => runSearch(false), 800)
})
let unmounted = false
onBeforeUnmount(() => { unmounted = true; clearTimeout(searchTimer) })

function runSearch(force: boolean): void {
  clearTimeout(searchTimer)
  const w = searchWord.value
  if (!w) return
  const hit = vocab.entries.find((e) => vocabKey(e.text) === vocabKey(w))
  if (hit) {
    remote.value = null
    void locate(hit.id)
  } else if (force || !partialHit.value) void askAi(w)
}

async function askAi(word: string): Promise<void> {
  const key = vocabKey(word)
  if (remote.value?.key === key && remote.value.state !== 'fail') return
  const cached = remoteCache.get(key)
  if (cached) { remote.value = { key, word, state: 'ok', gloss: cached }; return }
  remote.value = { key, word, state: 'busy' }
  const res = await vocab.lookup({ text: word, context: '', source: null })
  if (remote.value?.key !== key) return // 等结果期间已改了搜索词
  if (res.ok && res.entry.gloss) {
    remoteCache.set(key, res.entry.gloss)
    remote.value = { key, word, state: 'ok', gloss: res.entry.gloss }
  } else remote.value = { key, word, state: 'fail', reason: res.ok ? 'bad-response' : res.reason }
}

async function locate(id: string): Promise<void> {
  filter.value = 'all'
  exam.value = ''
  const idx = shown.value.findIndex((e) => e.id === id)
  if (idx >= visibleLimit.value) visibleLimit.value = idx + LIST_STEP
  open.value = id
  await nextTick()
  document.querySelector(`[data-entry="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

async function addRemote(): Promise<void> {
  const r = remote.value
  if (r?.state !== 'ok' || !(await vocab.add({ text: r.word, context: '', source: null }))) return
  toast(CET6.VOCAB_ADDED, 'success')
  remote.value = null
  const e = vocab.find(r.word)
  if (e) void locate(e.id)
}

// ---------------------------------------------------------------- 闪卡（FSRS，设计稿 docs/33-ui/flashcard-17~20）


/** 「再背一组」累加的新词额度 */
const extraFresh = ref(0)
const plan = computed(() => planVocabQueue(vocab.entries, today.value, { dailyNew: vocab.dailyNew, extraFresh: extraFresh.value }))

// 今日计划卡：复习数按记忆曲线到期推荐，新词数用户设，旁边标出推荐值
const forecast = computed(() => forecastVocabDue(vocab.entries, today.value))
const recommendedNew = computed(() => recommendDailyNew(forecast.value))
const planMinutes = computed(() => estimateVocabMinutes(plan.value.review, plan.value.fresh))
const forecastMax = computed(() => Math.max(1, ...forecast.value))
/** 预测条下的日期：今天 / 明天 / 周X（「6 天后」在 34px 宽的条下会挤出去） */
function forecastLabel(i: number): string {
  if (i < 2) return CET6.vocabForecastDay(i)
  const p = parseDateKey(shiftDateKey(today.value, i) ?? '')
  return p ? CET6.WEEKDAY_SHORT[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()] : ''
}

/** 开始时定下这一轮的队列；评分后学习步骤里的卡插回几张之后 */
const queue = ref<string[]>([])
const pos = ref(0)
const flipped = ref(false)
const repeats = new Map<string, number>()
const reviewing = computed(() => route.query.review === '1')
const card = computed(() => entryById.value.get(queue.value[pos.value]) ?? null)

// ---- 出题方向 + 发音（docs/41 §2）：偏好存本机，和列表的显示方式同一做法
const DIR_KEY = 'miai.cet6-vocab.direction'
const SPEAK_KEY = 'miai.cet6-vocab.autospeak'
function readPref(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function savePref(key: string, v: string): void {
  try { localStorage.setItem(key, v) } catch { /* 存不了就只在本次生效 */ }
}
const savedDir = readPref(DIR_KEY) as VocabDirection | null
const direction = ref<VocabDirection>(savedDir && VOCAB_DIRECTIONS.includes(savedDir) ? savedDir : 'en-zh')
const autoSpeak = ref(readPref(SPEAK_KEY) !== 'off')
watch(direction, (v) => savePref(DIR_KEY, v))
watch(autoSpeak, (v) => { savePref(SPEAK_KEY, v ? 'on' : 'off'); if (!v) stopSpeaking() })
const dirTabs = VOCAB_DIRECTIONS.map((k) => ({ key: k, label: CET6.VOCAB_DIR[k] }))
function cycleDirection(): void {
  direction.value = VOCAB_DIRECTIONS[(VOCAB_DIRECTIONS.indexOf(direction.value) + 1) % VOCAB_DIRECTIONS.length]
}
/** 手机上今日计划默认收成一行，点「计划」才展开每日新词与 7 天预测（docs/41 §3） */
const planOpen = ref(false)
const face = computed(() => (card.value ? cardFace(card.value, direction.value, today.value) : 'en-zh'))
/** 英文这一面露出来了（英→中的正面或任何背面）才给朗读按钮：中→英的正面念出来就等于报答案 */
const canSpeak = computed(() => hasEnglishVoice.value && !!card.value && (flipped.value || face.value === 'en-zh'))
watch(reviewing, (r) => { if (r) ensureEnglishVoice() }, { immediate: true })
watch(flipped, (f) => { if (f && autoSpeak.value && hasEnglishVoice.value && card.value) speakEnglish(card.value.text) })
const finished = computed(() => reviewing.value && queue.value.length > 0 && pos.value >= queue.value.length)
/** 卡片切换的过渡方向：前进 / 撤回 */
const slide = ref<'next' | 'prev'>('next')

/** 本轮统计 */
const session = ref({ graded: new Set<string>(), grades: 0, passed: 0, startedAt: 0 })
const progress = useProgressStore()

function startReview(): void {
  void router.push({ path: route.path, query: { review: '1' } })
}
function exitReview(): void {
  stopSpeaking()
  void router.push({ path: route.path })
}
function buildQueue(): void {
  queue.value = [...plan.value.ids]
  pos.value = 0
  flipped.value = false
  repeats.clear()
  undoStack.value = []
  session.value = { graded: new Set(), grades: 0, passed: 0, startedAt: Date.now() }
}
// 进入复习时（含从「今天」页直达、列表加载完成）建队列
watch([reviewing, () => vocab.loaded], ([r, loaded]) => { if (r && loaded && queue.value.length === 0) buildQueue() }, { immediate: true })
watch(reviewing, (r) => { if (!r) { queue.value = []; extraFresh.value = 0 } })

function moreRound(): void {
  extraFresh.value += VOCAB_DAILY.extraFresh
  buildQueue()
}

/** 剩余队列里各状态的数量（顶栏 新 · 重学 · 复习） */
const counts = computed(() => {
  let f = 0, l = 0, r = 0
  const map = entryById.value
  for (const id of new Set(queue.value.slice(pos.value))) {
    const s = map.get(id)?.review?.state
    if (s === undefined) f++
    else if (s === 1 || s === 3) l++
    else r++
  }
  return CET6.vocabQueueCounts(f, l, r)
})

function stateLabel(e: Cet6VocabEntry): string {
  const s = e.review?.state
  return s === undefined || s === 0 ? CET6.VOCAB_STATE.fresh : s === 1 ? CET6.VOCAB_STATE.learning : s === 3 ? CET6.VOCAB_STATE.relearning : CET6.VOCAB_STATE.review
}

/** 挖空原句：把词换成下划线 */
function clozeContext(e: Cet6VocabEntry): string {
  const [a, w, b] = splitContext(e)
  return w ? `${a}${'_'.repeat(Math.min(12, Math.max(4, w.length)))}${b}` : ''
}

/** 四档按钮下的下次间隔（翻面时算一次） */
const intervals = computed<Record<Cet6VocabGrade, string>>(() => {
  const c = card.value
  const now = new Date()
  const p = previewVocabDue(c?.review ?? null, now)
  const label = (iso: string): string => (isShortStep(iso, now) ? CET6.VOCAB_AGAIN_SOON : CET6.vocabInterval(Math.max(1, Math.round((Date.parse(iso) - now.getTime()) / 86400000))))
  return { again: label(p.again), hard: label(p.hard), good: label(p.good), easy: label(p.easy) }
})

// 撤回：评分前的 review（纯对象拷贝）+ 当时的队列位置
const undoStack = ref<Array<{ id: string; review: Cet6VocabReview | null; after: Cet6VocabReview | null; pos: number; queue: string[]; mastered: boolean; passed: boolean; first: boolean }>>([])

let gradeBusy = false
async function grade(g: Cet6VocabGrade): Promise<void> {
  const c = card.value
  if (!c || !flipped.value || gradeBusy) return
  gradeBusy = true
  const prev = c.review ? structuredClone(toRaw(c.review)) : null
  const ok = await vocab.grade(c.id, g)
  gradeBusy = false
  if (!ok) return
  const first = !session.value.graded.has(c.id)
  undoStack.value = [...undoStack.value.slice(-19), { id: c.id, review: prev, after: vocab.entries.find((e) => e.id === c.id)?.review ?? null, pos: pos.value, queue: [...queue.value], mastered: false, passed: g !== 'again', first }]
  session.value.graded.add(c.id)
  session.value.grades++
  if (g !== 'again') session.value.passed++
  // 还在学习步骤里（分钟级）：插回 3 张之后再考，每张最多重现 3 次
  const after = vocab.entries.find((e) => e.id === c.id)?.review
  const n = repeats.get(c.id) ?? 0
  if (after && isShortStep(after.dueAt, new Date()) && n < VOCAB_MAX_REPEATS) {
    repeats.set(c.id, n + 1)
    const q = [...queue.value]
    q.splice(Math.min(q.length, pos.value + 4), 0, c.id)
    queue.value = q
  }
  advance()
}

function advance(): void {
  slide.value = 'next'
  pos.value++
  flipped.value = false
}

async function undo(): Promise<void> {
  const last = undoStack.value[undoStack.value.length - 1]
  if (!last) return
  const ok = last.mastered ? (await vocab.setMastered(last.id, false), true) : await vocab.restore(last.id, last.review, last.after)
  if (!ok) return
  undoStack.value = undoStack.value.slice(0, -1)
  if (!last.mastered) {
    session.value.grades--
    if (last.passed) session.value.passed--
    if (last.first) session.value.graded.delete(last.id)
    const r = repeats.get(last.id)
    if (r) repeats.set(last.id, r - 1)
  }
  queue.value = last.queue
  slide.value = 'prev'
  pos.value = last.pos
  flipped.value = true
}

/** M：标为已掌握并跳过（可撤回） */
async function masterCurrent(): Promise<void> {
  const c = card.value
  if (!c) return
  await vocab.setMastered(c.id, true)
  undoStack.value = [...undoStack.value.slice(-19), { id: c.id, review: null, after: null, pos: pos.value, queue: [...queue.value], mastered: true, passed: false, first: false }]
  queue.value = queue.value.filter((id, i) => i < pos.value || id !== c.id)
  slide.value = 'next'
  flipped.value = false
}

/** 结算页数据 */
const summary = computed(() => {
  const s = session.value
  const tomorrow = shiftDateKey(today.value, 1) ?? ''
  return {
    count: s.graded.size,
    rate: s.grades ? Math.round((s.passed / s.grades) * 100) : 0,
    seconds: s.startedAt ? Math.round((Date.now() - s.startedAt) / 1000) : 0,
    streak: progress.profile?.stats.streakDays ?? 0,
    overflow: plan.value.fresh ? 0 : plan.value.overflow,
    tomorrow: vocab.entries.filter((e) => !e.mastered && e.review?.due === tomorrow).length
  }
})

function onKey(e: KeyboardEvent): void {
  if (!reviewing.value || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Escape') { exitReview(); return }
  if (e.key === 'z' || e.key === 'Z') { e.preventDefault(); void undo(); return }
  if (finished.value || !card.value) return
  if (e.key === 'm' || e.key === 'M') { e.preventDefault(); void masterCurrent(); return }
  if ((e.key === ' ' || e.key === 'Enter') && !flipped.value) { e.preventDefault(); flipped.value = true; return }
  if ((e.key === ' ' || e.key === 'Enter') && flipped.value) { e.preventDefault(); void grade('good'); return }
  const g = VOCAB_GRADES[Number(e.key) - 1]
  if (g && flipped.value) { e.preventDefault(); void grade(g) }
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey); stopSpeaking() })
</script>

<template>
  <div v-if="reviewing" class="pg cv-review">
    <div class="cv-review-bar">
      <button type="button" class="cv-link" :aria-label="CET6.VOCAB_REVIEW_EXIT" @click="exitReview"><MiIcon name="arrow-left" :size="14" /><span class="cv-exit-label">{{ CET6.VOCAB_REVIEW_EXIT }}</span></button>
      <span class="cv-spacer" />
      <template v-if="!finished && queue.length">
        <span class="cv-counts"><span class="cv-c-new">{{ counts[0] }}</span><span class="cv-c-learn">{{ counts[1] }}</span><span class="cv-c-rev">{{ counts[2] }}</span></span>
      </template>
      <MiTabs v-model="direction" class="cv-dir" data-testid="vocab-direction" :tabs="dirTabs" :aria-label="CET6.VOCAB_DIR_LABEL" />
      <button type="button" class="cv-pill cv-dir-cycle" :title="CET6.VOCAB_DIR_LABEL" data-action="cycle-direction" @click="cycleDirection">{{ CET6.VOCAB_DIR[direction] }}</button>
      <button v-if="hasEnglishVoice" type="button" class="cv-pill cv-autospeak" :aria-pressed="autoSpeak" :title="CET6.VOCAB_AUTOSPEAK_HINT" data-action="toggle-autospeak" @click="autoSpeak = !autoSpeak"><MiIcon :name="autoSpeak ? 'volume' : 'volume-x'" :size="13" /><span>{{ CET6.VOCAB_AUTOSPEAK }}</span></button>
      <button type="button" class="cv-pill" :disabled="undoStack.length === 0" data-action="undo" @click="undo">{{ CET6.VOCAB_UNDO }}</button>
      <span v-if="!finished && card" class="cv-state" :data-state="card.review?.state ?? 0">{{ stateLabel(card) }}</span>
      <span v-if="!finished && queue.length" class="pg-meta cv-num">{{ CET6.vocabReviewProgress(Math.min(pos + 1, queue.length), queue.length) }}</span>
    </div>
    <div v-if="queue.length" class="cv-progress" aria-hidden="true"><span :style="{ width: `${(pos / queue.length) * 100}%` }" /></div>

    <Transition :name="`cv-slide-${slide}`" mode="out-in">
      <div v-if="finished || (vocab.loaded && queue.length === 0)" key="done" class="cv-done">
        <MiIcon name="circle-check" :size="32" />
        <h2>{{ queue.length ? CET6.VOCAB_REVIEW_DONE : CET6.VOCAB_NOTHING_DUE }}</h2>
        <dl v-if="queue.length" class="cv-stats">
          <div><dt>{{ CET6.VOCAB_STAT.count }}</dt><dd>{{ summary.count }}</dd></div>
          <div><dt>{{ CET6.VOCAB_STAT.rate }}</dt><dd>{{ summary.rate }}%</dd></div>
          <div><dt>{{ CET6.VOCAB_STAT.time }}</dt><dd>{{ CET6.vocabDuration(summary.seconds) }}</dd></div>
          <div><dt>{{ CET6.VOCAB_STAT.streak }}</dt><dd>{{ CET6.vocabStreak(summary.streak) }}</dd></div>
        </dl>
        <p class="pg-meta">
          <template v-if="summary.overflow">{{ CET6.vocabOverflow(summary.overflow) }} · </template>{{ CET6.vocabTomorrow(summary.tomorrow) }}
        </p>
        <div class="cv-done-actions">
          <MiButton @click="exitReview">{{ CET6.VOCAB_BACK_LIST }}</MiButton>
          <MiButton v-if="summary.overflow" variant="primary" data-action="more-round" @click="moreRound">{{ CET6.vocabMoreRound }}</MiButton>
        </div>
      </div>

      <section v-else-if="card" :key="`${card.id}-${pos}`" class="cv-card" aria-live="polite" :title="flipped ? CET6.VOCAB_REVIEW_KEYS_BACK : CET6.VOCAB_REVIEW_KEYS_FRONT">
        <template v-if="!flipped && face === 'zh-en'">
          <p class="cv-word cv-word-zh" data-face="zh-en">{{ card.gloss?.meaning }}</p>
          <p class="pg-meta">{{ card.gloss?.pos ? `${card.gloss.pos} · ` : '' }}{{ CET6.VOCAB_RECALL_EN }}</p>
        </template>
        <template v-else>
          <p class="cv-word" :class="{ sentence: card.kind === 'sentence', small: flipped }" lang="en">
            {{ card.text }}<span v-if="flipped && card.gloss?.phonetic" class="cv-ph">{{ card.gloss.phonetic }}</span><span v-if="flipped && card.gloss?.pos" class="cv-ph">{{ card.gloss.pos }}</span>
            <button v-if="canSpeak" type="button" class="cv-speak" :title="CET6.VOCAB_SPEAK" :aria-label="CET6.VOCAB_SPEAK" data-action="speak" @click.stop="speakEnglish(card.text)"><MiIcon name="volume" :size="16" /></button>
          </p>
          <p v-if="!flipped && card.gloss?.phonetic" class="pg-meta">{{ card.gloss.phonetic }}</p>
        </template>
        <p v-if="!flipped && clozeContext(card)" class="cv-ctx" lang="en">{{ clozeContext(card) }}</p>

        <div v-if="flipped" class="cv-back">
          <Cet6GlossBody v-if="card.gloss" :gloss="{ ...card.gloss, structure: card.kind === 'sentence' ? card.gloss.structure : [] }" centered class="cv-card-gloss">
            <p v-if="card.context" class="cv-ctx" lang="en">
              <template v-for="(part, i) in splitContext(card)" :key="i"><mark v-if="i === 1">{{ part }}</mark><template v-else>{{ part }}</template></template>
            </p>
            <p v-if="card.source" class="pg-meta">{{ sourceLabel(card) }}</p>
          </Cet6GlossBody>
          <template v-else>
            <p class="pg-meta">{{ CET6.VOCAB_NO_GLOSS }}</p>
            <p v-if="card.context" class="cv-ctx" lang="en">
              <template v-for="(part, i) in splitContext(card)" :key="i"><mark v-if="i === 1">{{ part }}</mark><template v-else>{{ part }}</template></template>
            </p>
            <p v-if="card.source" class="pg-meta">{{ sourceLabel(card) }}</p>
          </template>
        </div>
        <MiButton v-else variant="primary" class="cv-show" @click="flipped = true">{{ CET6.VOCAB_SHOW }}</MiButton>
      </section>
    </Transition>

    <Transition name="cv-rise">
      <div v-if="flipped && card && !finished" class="cv-grades-wrap">
        <div class="cv-grades">
          <button v-for="(g, i) in VOCAB_GRADES" :key="g" type="button" class="cv-grade" :data-grade="g" @click="grade(g)">
            <span class="cv-grade-label">{{ CET6.VOCAB_GRADE[g] }}<kbd>{{ i + 1 }}</kbd></span>
            <span class="cv-grade-hint">{{ intervals[g] }}</span>
          </button>
        </div>
      </div>
    </Transition>
  </div>
  <div v-else class="pg cet6-vocab">
    <div class="pg-head">
      <h1 class="page-title pg-title">{{ CET6.VOCAB_TITLE }}</h1>
      <div class="cv-head-actions">
        <label class="pg-search">
          <MiIcon name="search" :size="14" />
          <input v-model="query" type="search" :placeholder="CET6.VOCAB_SEARCH" :aria-label="CET6.VOCAB_SEARCH" @keydown.enter.prevent="runSearch(true)" />
        </label>
        <MiButton variant="primary" icon="play" :disabled="plan.ids.length === 0" data-action="start-review" @click="startReview">
          {{ CET6.vocabStartReview(plan.ids.length) }}
        </MiButton>
      </div>
    </div>

    <section v-if="vocab.entries.length" class="cv-plan" :class="{ open: planOpen }" data-section="plan">
      <div class="cv-plan-compact">
        <div class="cv-plan-sum">
          <b>{{ CET6.vocabPlanSummary(plan.review, plan.fresh) }}</b>
          <button type="button" class="cv-plan-toggle" :aria-expanded="planOpen" data-action="toggle-plan" @click="planOpen = !planOpen">
            {{ CET6.vocabPlanMinutes(planMinutes) }} · {{ CET6.VOCAB_PLAN_MORE }}<MiIcon name="chevron-right" :size="12" class="cv-plan-chev" />
          </button>
        </div>
        <MiButton variant="primary" size="sm" :disabled="plan.ids.length === 0" data-action="start-review-compact" @click="startReview">{{ CET6.VOCAB_START_SHORT }}</MiButton>
      </div>
      <div class="cv-plan-main">
        <h2 class="cv-plan-title">{{ CET6.VOCAB_PLAN_TITLE }}</h2>
        <div class="cv-plan-nums">
          <div class="cv-plan-num"><b>{{ plan.review }}</b><span>{{ CET6.VOCAB_PLAN_REVIEW }}</span></div>
          <div class="cv-plan-num"><b>{{ plan.fresh }}</b><span>{{ CET6.VOCAB_PLAN_NEW }}</span></div>
          <div class="cv-plan-num"><b>{{ CET6.vocabPlanMinutes(planMinutes) }}</b><span>&nbsp;</span></div>
        </div>
        <p class="pg-meta cv-plan-hint">{{ CET6.VOCAB_PLAN_REVIEW_HINT }}</p>
        <div class="cv-plan-set" role="group" :aria-label="CET6.VOCAB_PLAN_NEW_LABEL">
          <span class="pg-meta">{{ CET6.VOCAB_PLAN_NEW_LABEL }}</span>
          <button
            v-for="n in VOCAB_DAILY.options"
            :key="n"
            type="button"
            class="pg-chip"
            :class="{ active: vocab.dailyNew === n }"
            :aria-pressed="vocab.dailyNew === n"
            :title="n === recommendedNew ? CET6.vocabRecommendWhy(n) : undefined"
            @click="vocab.setDailyNew(n)"
          >
            {{ n }}<span v-if="n === recommendedNew" class="cv-rec">{{ CET6.VOCAB_RECOMMENDED }}</span>
          </button>
        </div>
      </div>
      <div class="cv-forecast" :aria-label="CET6.VOCAB_FORECAST">
        <span class="pg-meta">{{ CET6.VOCAB_FORECAST }}</span>
        <div class="cv-bars">
          <div v-for="(n, i) in forecast" :key="i" class="cv-bar" :title="`${forecastLabel(i)} ${n}`">
            <span class="cv-bar-n">{{ n || '' }}</span>
            <span class="cv-bar-fill" :style="{ height: `${Math.max(2, (n / forecastMax) * 56)}px` }" :class="{ today: i === 0 }" />
            <span class="cv-bar-d">{{ forecastLabel(i) }}</span>
          </div>
        </div>
      </div>
    </section>

    <div class="pg-toolbar">
      <div class="pg-chips" role="group" :aria-label="CET6.VOCAB_FILTER_LABEL">
        <button
          v-for="f in FILTERS"
          :key="f"
          type="button"
          class="pg-chip"
          :class="{ active: filter === f }"
          :aria-pressed="filter === f"
          @click="filter = f"
        >
          {{ CET6.VOCAB_FILTER[f] }}<span v-if="filterCount(f) !== null" class="cv-chip-num">{{ filterCount(f) }}</span>
        </button>
      </div>
      <span class="cv-spacer" />
      <MiButton v-if="fill || incomplete.length" size="sm" icon="sparkles" :disabled="!!fill" data-action="fill-gloss" @click="fillAll">
        {{ fill ? CET6.vocabFilling(fill.done, fill.total) : CET6.vocabFillAll(incomplete.length) }}
      </MiButton>
      <div class="cv-modes" role="group" :aria-label="CET6.VOCAB_MODE_LABEL">
        <button v-for="m in MODES" :key="m" type="button" class="pg-chip" :class="{ active: mode === m }" :aria-pressed="mode === m" @click="mode = m">
          {{ CET6.VOCAB_MODE[m] }}
        </button>
      </div>
      <MiSelect v-if="examOptions.length > 2" v-model="exam" :options="examOptions" />
    </div>

    <p v-if="searchWord && !remote && partialHit" class="pg-meta cv-search-hint">{{ CET6.VOCAB_SEARCH_ENTER }}</p>
    <section v-if="remote" class="cv-remote" aria-live="polite">
      <p v-if="remote.state === 'busy'" class="pg-meta">{{ CET6.VOCAB_SEARCH_LOOKING }}</p>
      <p v-else-if="remote.state === 'fail'" class="pg-meta cv-remote-fail">{{ CET6.LOOKUP_FAIL[remote.reason] }}</p>
      <template v-else>
        <div class="cv-remote-head">
          <span class="cv-row-word" lang="en">{{ remote.word }}</span>
          <span v-if="remote.gloss.phonetic" class="cv-row-ph">{{ remote.gloss.phonetic }}</span>
          <span v-if="remote.gloss.pos" class="pg-meta">{{ remote.gloss.pos }}</span>
          <span class="cv-spacer" />
          <MiButton size="sm" variant="primary" icon="plus" @click="addRemote">{{ CET6.VOCAB_ADD }}</MiButton>
        </div>
        <Cet6GlossBody :gloss="remote.gloss" />
      </template>
    </section>

    <div v-if="shown.length === 0 && !remote" class="pg-empty">
      <p>{{ vocab.entries.length === 0 ? CET6.VOCAB_EMPTY : CET6.VOCAB_NO_MATCH }}</p>
    </div>

    <div v-if="groups.length" class="cv-groups">
    <section v-for="g in groups" :key="g.label" class="cv-group">
      <h2 class="cv-group-label">{{ g.label }}</h2>
      <div class="pg-rows">
        <div v-for="e in g.items" :key="e.id" class="cv-item" :class="{ open: open === e.id, mastered: e.mastered }" :data-entry="e.id">
          <button type="button" class="cv-row" :aria-expanded="open === e.id" @click="open = open === e.id ? null : e.id">
            <span v-if="hideEn(e)" class="cv-mask" :title="CET6.VOCAB_REVEAL" @click.stop="toggle('en', e.id)">{{ CET6.VOCAB_REVEAL }}</span>
            <span v-else class="cv-row-en" :class="{ sentence: e.kind === 'sentence' }" :title="CET6.VOCAB_HIDE" @click.stop="toggle('en', e.id)">
              <span class="cv-row-word" :class="{ sentence: e.kind === 'sentence' }" lang="en">{{ e.text }}</span>
              <span v-if="e.kind === 'word' && e.gloss?.phonetic" class="cv-row-ph">{{ e.gloss.phonetic }}</span>
            </span>
            <span v-if="hideZh(e) && shortGloss(e)" class="cv-mask" :title="CET6.VOCAB_REVEAL" @click.stop="toggle('zh', e.id)">{{ CET6.VOCAB_REVEAL }}</span>
            <span v-else-if="shortGloss(e)" class="cv-row-gloss cv-click" :title="CET6.VOCAB_HIDE" @click.stop="toggle('zh', e.id)">{{ shortGloss(e) }}</span>
            <span v-else class="cv-row-gloss empty">{{ CET6.VOCAB_NO_GLOSS }}</span>
            <span v-if="isDueReview(e)" class="cv-tag">{{ CET6.VOCAB_DUE_TAG }}</span>
            <span v-else-if="!e.review && !e.mastered" class="cv-tag cv-tag-new">{{ CET6.VOCAB_STATE.fresh }}</span>
            <MiIcon v-else-if="e.mastered" name="circle-check" :size="14" class="cv-row-ok" />
            <MiIcon name="chevron-right" :size="14" class="cv-row-chev" />
          </button>

          <div class="mi-collapse" :class="{ 'is-open': open === e.id }" :inert="open !== e.id || undefined">
            <div class="mi-collapse-inner">
              <div v-if="mountedIds[e.id] || open === e.id" class="cv-detail">
                <p v-if="e.gloss?.pos" class="pg-meta">{{ e.gloss.pos }}</p>
                <Cet6GlossBody v-if="e.gloss" :gloss="e.gloss" />
                <p v-if="e.context" class="cv-ctx" lang="en">
                  <template v-for="(part, i) in splitContext(e)" :key="i"><mark v-if="i === 1">{{ part }}</mark><template v-else>{{ part }}</template></template>
                </p>
                <div class="cv-actions">
                  <MiButton v-if="e.source" size="sm" icon="external" @click="openSource(e)">{{ CET6.VOCAB_OPEN_SOURCE }}</MiButton>
                  <MiButton v-if="glossIncomplete(e)" size="sm" icon="sparkles" :disabled="busy.has(e.id)" @click="lookup(e)">
                    {{ busy.has(e.id) ? CET6.VOCAB_LOOKUP_BUSY : e.gloss ? CET6.VOCAB_LOOKUP_MORE : CET6.VOCAB_LOOKUP }}
                  </MiButton>
                  <MiButton size="sm" icon="circle-check" :aria-pressed="e.mastered" @click="vocab.setMastered(e.id, !e.mastered)">
                    {{ e.mastered ? CET6.VOCAB_UNMASTERED : CET6.VOCAB_MASTERED }}
                  </MiButton>
                  <span class="cv-spacer" />
                  <span v-if="e.source" class="pg-meta">{{ sourceLabel(e) }}</span>
                  <MiButton size="sm" variant="ghost" icon="trash" :aria-label="CET6.VOCAB_DELETE" @click="vocab.removeWithUndo(e)">{{ CET6.VOCAB_DELETE }}</MiButton>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
    <MiButton v-if="shown.length > visibleLimit" variant="secondary" class="cv-more" data-action="show-more" @click="visibleLimit += LIST_STEP">
      {{ CET6.vocabShowMore(shown.length - visibleLimit) }}
    </MiButton>
    </div>
  </div>
</template>

<style scoped>
.cv-head-actions { display: flex; align-items: center; gap: var(--mi-sp-2); flex-wrap: wrap; }
.cv-chip-num { margin-left: 4px; color: var(--mi-text-3); font-variant-numeric: tabular-nums; }
.pg-chip.active .cv-chip-num { color: inherit; }

/* 分组：日期小标题 + 行 */
.cv-groups { display: flex; flex-direction: column; gap: 20px; }
.cv-more { align-self: center; }
.cv-group-label { margin: 0 0 var(--mi-sp-1); font-size: var(--mi-fs-caption); font-weight: 500; color: var(--mi-text-3); }
.cv-item { border-bottom: 1px solid var(--mi-border); }
.cv-item:last-child { border-bottom: 0; }
.cv-row {
  display: flex; align-items: baseline; gap: var(--mi-sp-3); width: 100%; min-height: var(--mi-row-h); padding: var(--mi-sp-2) var(--mi-sp-1);
  border: 0; border-radius: 6px; background: transparent; color: var(--mi-text); font: inherit; text-align: left; cursor: pointer;
  transition: background-color var(--mi-dur-fast) var(--mi-ease);
}
.cv-row:hover { background: var(--mi-blue-light); }
.cv-row:focus-visible { outline: 2px solid var(--mi-border-control); outline-offset: -2px; }
.cv-row-word { flex: 0 1 auto; min-width: 0; font-family: var(--mi-font-serif); font-size: var(--mi-fs-read); font-weight: 500; overflow-wrap: anywhere; }
.cv-row-word.sentence { flex: 1 1 60%; font-size: var(--mi-fs-body); font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cv-row-ph { flex-shrink: 0; color: var(--mi-text-3); font-size: var(--mi-fs-caption); }
.cv-row-gloss { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--mi-text-2); font-size: var(--mi-fs-label); }
.cv-row-gloss.empty { color: var(--mi-text-3); }
.cv-tag { flex-shrink: 0; padding: 1px 8px; border-radius: 999px; background: var(--mi-warn-fill); color: var(--mi-warn-deep); font-size: var(--mi-fs-caption); }
.cv-tag-new { background: var(--mi-blue-light); color: var(--mi-blue-deep); }
.cv-row-ok { flex-shrink: 0; color: var(--mi-success-deep); align-self: center; }
.cv-row-chev { flex-shrink: 0; align-self: center; color: var(--mi-text-3); transition: transform var(--mi-dur-fast) var(--mi-ease); }
.cv-item.open .cv-row-chev { transform: rotate(90deg); }
.cv-item.mastered .cv-row-word { color: var(--mi-text-2); }

.cv-detail { display: flex; flex-direction: column; gap: 4px; padding: 0 var(--mi-sp-1) var(--mi-sp-3); }
.cv-ctx { margin: 4px 0 0; font-family: var(--mi-font-serif); font-size: var(--mi-fs-label); line-height: 1.7; color: var(--mi-text-2); text-wrap: pretty; }
.cv-ctx mark { padding: 0 2px; border-radius: 3px; background: var(--mi-warn-fill); color: var(--mi-text); }
.cv-actions { display: flex; align-items: center; flex-wrap: wrap; gap: var(--mi-sp-2); margin-top: var(--mi-sp-2); }
.cv-spacer { flex: 1; }

/* 今日计划 */
.cv-plan { container-type: inline-size; display: flex; gap: var(--mi-sp-6); align-items: flex-end; justify-content: space-between; flex-wrap: wrap; margin-bottom: var(--mi-sp-4); padding: var(--mi-sp-4) var(--mi-sp-5, 20px); border: 1px solid var(--mi-border); border-radius: 12px; background: var(--mi-card); }
.cv-plan-compact { display: none; }
.cv-plan-main { display: flex; flex-direction: column; gap: var(--mi-sp-2); min-width: 0; }
.cv-plan-title { margin: 0; font-size: var(--mi-fs-label); font-weight: 500; color: var(--mi-text-2); }
.cv-plan-nums { display: flex; gap: var(--mi-sp-6); }
.cv-plan-num { display: flex; align-items: baseline; gap: 6px; }
.cv-plan-num b { font-size: var(--mi-fs-title); font-weight: 500; font-variant-numeric: tabular-nums; }
.cv-plan-num span { color: var(--mi-text-3); font-size: var(--mi-fs-caption); }
.cv-plan-hint { margin: 0; }
.cv-plan-set { display: flex; align-items: center; flex-wrap: wrap; gap: 2px; margin-top: 2px; }
.cv-plan-set > .pg-meta { margin-right: var(--mi-sp-2); }
.cv-rec { margin-left: 4px; padding: 0 5px; border-radius: 999px; background: var(--mi-success-fill); color: var(--mi-success-deep); font-size: var(--mi-fs-caption); font-weight: 400; }
.cv-forecast { display: flex; flex-direction: column; gap: 6px; }
.cv-bars { display: flex; align-items: flex-end; gap: 6px; height: 92px; }
.cv-bar { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 3px; width: 34px; height: 100%; }
.cv-bar-n { color: var(--mi-text-2); font-size: var(--mi-fs-caption); font-variant-numeric: tabular-nums; }
.cv-bar-fill { width: 18px; border-radius: 4px 4px 2px 2px; background: color-mix(in srgb, var(--mi-text-3) 70%, transparent); transition: height var(--mi-dur-slow) var(--mi-ease-out); }
.cv-bar-fill.today { background: var(--mi-blue-deep); }
@container (max-width: 560px) {
  .cv-forecast { width: 100%; }
  .cv-bars { justify-content: space-between; }
}
.cv-bar-d { color: var(--mi-text-3); font-size: var(--mi-fs-caption); white-space: nowrap; }

/* 显示方式 + 遮挡块 */
.cv-modes { display: inline-flex; gap: 2px; padding: 2px; border: 1px solid var(--mi-border); border-radius: var(--mi-radius-ctl); }
.cv-mask {
  flex: 0 1 auto; min-width: 72px; padding: 1px 10px; border-radius: 6px; background: var(--mi-border); color: var(--mi-text-2);
  font-size: var(--mi-fs-caption); cursor: pointer; user-select: none; transition: background-color var(--mi-dur-fast) var(--mi-ease);
}
.cv-mask:hover { background: var(--mi-blue-light); color: var(--mi-text); }
.cv-row-en { display: inline-flex; align-items: baseline; gap: var(--mi-sp-3); min-width: 0; cursor: pointer; }
.cv-row-en.sentence { flex: 1 1 60%; overflow: hidden; }
.cv-click { cursor: pointer; }

/* 搜索：不在生词本里的 AI 释义 */
.cv-search-hint { margin: 0 0 var(--mi-sp-2); }
.cv-remote { display: flex; flex-direction: column; gap: 6px; margin-bottom: var(--mi-sp-4); padding: var(--mi-sp-3) var(--mi-sp-4); border: 1px solid var(--mi-border); border-radius: 10px; background: var(--mi-card); }
.cv-remote-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--mi-sp-3); }
.cv-remote-fail { color: var(--mi-warn-deep); }
.cv-card-gloss { width: 100%; max-width: 56ch; }
.cv-card-gloss .cv-ctx { margin: 4px 0 0; }
.cv-link { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: transparent; color: var(--mi-text-2); font: var(--mi-fs-label) var(--mi-font-family); cursor: pointer; }
.cv-link:hover { color: var(--mi-text); }

/* 闪卡（设计稿 docs/33-ui/flashcard-17~20） */
.cv-review { max-width: 640px; margin-inline: auto; }
.cv-review-bar { display: flex; align-items: center; gap: var(--mi-sp-3); }
/* 顶栏一行放完：各项不折行、不被挤压，只让中间的空白伸缩（手机 390px 上曾挤成竖排） */
.cv-review-bar > * { flex-shrink: 0; white-space: nowrap; }
.cv-review-bar > .cv-spacer { flex: 1 1 0; min-width: 0; }
.cv-num { font-variant-numeric: tabular-nums; }
.cv-counts { display: inline-flex; gap: 10px; font-size: var(--mi-fs-label); font-variant-numeric: tabular-nums; }
.cv-c-new { color: var(--mi-blue-deep); }
.cv-c-learn { color: var(--mi-error-deep); }
.cv-c-rev { color: var(--mi-success-deep); }
.cv-pill { padding: 2px 10px; border: 1px solid var(--mi-border); border-radius: 6px; background: transparent; color: var(--mi-text-2); font: var(--mi-fs-caption) var(--mi-font-family); cursor: pointer; transition: background-color var(--mi-dur-fast) var(--mi-ease); }
.cv-pill:hover:not(:disabled) { background: var(--mi-blue-light); color: var(--mi-text); }
.cv-pill:disabled { opacity: 0.45; cursor: default; }
.cv-progress { height: 3px; margin: var(--mi-sp-3) 0 var(--mi-sp-6); border-radius: 999px; background: var(--mi-border); overflow: hidden; }
.cv-progress span { display: block; height: 100%; background: var(--mi-blue-deep); transition: width var(--mi-dur-slow) var(--mi-ease-out); }

.cv-card { display: flex; flex-direction: column; align-items: center; gap: var(--mi-sp-3); padding: var(--mi-sp-8) var(--mi-sp-6); border: 1px solid var(--mi-border); border-radius: 14px; background: var(--mi-card); text-align: center; }
.cv-state { padding: 1px 8px; border-radius: 999px; background: var(--mi-warn-fill); color: var(--mi-warn-deep); font-size: var(--mi-fs-caption); }
.cv-state[data-state='0'] { background: var(--mi-blue-light); color: var(--mi-blue-deep); }
.cv-state[data-state='1'], .cv-state[data-state='3'] { background: var(--mi-error-fill); color: var(--mi-error-deep); }
.cv-word { margin: 0; font-family: var(--mi-font-serif); font-size: var(--mi-fs-hero); font-weight: 500; line-height: 1.25; overflow-wrap: anywhere; transition: font-size var(--mi-dur) var(--mi-ease-out); }
.cv-word.small { font-size: var(--mi-fs-title); }
.cv-word.sentence { font-size: var(--mi-fs-read); font-weight: 400; line-height: 1.6; text-wrap: pretty; }
.cv-ph { margin-left: 12px; font-family: var(--mi-font-family); font-size: var(--mi-fs-label); font-weight: 400; color: var(--mi-text-3); }
.cv-card .cv-ctx { max-width: 52ch; }
.cv-back { display: flex; flex-direction: column; align-items: center; gap: 8px; width: 100%; padding-top: var(--mi-sp-3); border-top: 1px dashed var(--mi-border); animation: cv-in var(--mi-dur-slow) var(--mi-ease-out) both; }
@keyframes cv-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
.cv-show { margin-top: var(--mi-sp-2); }
.cv-word-zh { font-family: var(--mi-font-family); }
.cv-speak { display: inline-flex; vertical-align: middle; margin-left: 10px; padding: 5px; border: 0; border-radius: 999px; background: var(--mi-blue-light); color: var(--mi-text-2); cursor: pointer; }
.cv-speak:hover { color: var(--mi-text); }
.cv-autospeak { display: inline-flex; align-items: center; gap: 4px; }
.cv-autospeak[aria-pressed='false'] { color: var(--mi-text-3); }
.cv-dir-cycle { display: none; }

.cv-grades-wrap { margin-top: var(--mi-sp-4); }
.cv-grades { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--mi-sp-2); }
.cv-grade { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 10px var(--mi-sp-2); border: 1px solid var(--mi-border); border-radius: 10px; background: var(--mi-card); font: inherit; cursor: pointer; touch-action: manipulation; transition: border-color var(--mi-dur-fast) var(--mi-ease), background-color var(--mi-dur-fast) var(--mi-ease), transform 60ms var(--mi-ease-out); }
.cv-grade:active { transform: scale(0.97); }
.cv-grade:focus-visible { outline: 2px solid var(--mi-border-control); outline-offset: 2px; }
.cv-grade[data-grade='again']:hover { border-color: var(--mi-error-deep); background: var(--mi-error-fill); }
.cv-grade[data-grade='hard']:hover { border-color: var(--mi-warn-edge); background: var(--mi-warn-fill); }
.cv-grade[data-grade='good']:hover { border-color: var(--mi-success-deep); background: var(--mi-success-fill); }
.cv-grade[data-grade='easy']:hover { border-color: var(--mi-blue-deep); background: var(--mi-blue-light); }
.cv-grade-label { display: inline-flex; align-items: center; gap: 6px; font-size: var(--mi-fs-body); font-weight: 500; color: var(--mi-text); }
.cv-grade-label kbd { padding: 0 5px; border: 1px solid var(--mi-border); border-radius: 4px; font: var(--mi-fs-caption) var(--mi-font-family); color: var(--mi-text-3); }
.cv-grade-hint { font-size: var(--mi-fs-caption); color: var(--mi-text-3); }

.cv-done { display: flex; flex-direction: column; align-items: center; gap: var(--mi-sp-3); padding: var(--mi-sp-8) 0; color: var(--mi-success-deep); text-align: center; }
.cv-done h2 { margin: 0; color: var(--mi-text); font-size: var(--mi-fs-title); font-weight: 500; text-wrap: balance; }
.cv-stats { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--mi-sp-2) var(--mi-sp-6); margin: 0; color: var(--mi-text); }
.cv-stats > div { display: flex; align-items: baseline; gap: 6px; }
.cv-stats dt { color: var(--mi-text-3); font-size: var(--mi-fs-label); }
.cv-stats dd { margin: 0; font-size: var(--mi-fs-body); font-weight: 500; font-variant-numeric: tabular-nums; }
.cv-done-actions { display: flex; gap: var(--mi-sp-2); }

/* 切卡：前进从右滑入、撤回从左滑入；评分栏从下浮起 */
.cv-slide-next-enter-active, .cv-slide-prev-enter-active { transition: opacity var(--mi-dur) var(--mi-ease-out), transform var(--mi-dur) var(--mi-ease-out); }
/* 退场要短，不挡下一张进场 */
.cv-slide-next-leave-active, .cv-slide-prev-leave-active { transition: opacity var(--mi-dur-exit) var(--mi-ease), transform var(--mi-dur-exit) var(--mi-ease); }
.cv-slide-next-enter-from { opacity: 0; transform: translateX(24px); }
.cv-slide-next-leave-to { opacity: 0; transform: translateX(-24px); }
.cv-slide-prev-enter-from { opacity: 0; transform: translateX(-24px); }
.cv-slide-prev-leave-to { opacity: 0; transform: translateX(24px); }
.cv-rise-enter-active { transition: opacity var(--mi-dur) var(--mi-ease-out), transform var(--mi-dur) var(--mi-ease-out); }
.cv-rise-leave-active { transition: opacity var(--mi-dur-exit) var(--mi-ease); }
.cv-rise-enter-from { opacity: 0; transform: translateY(10px); }
.cv-rise-leave-to { opacity: 0; }
/* 「减少动态效果」由全局 motion.css 总闸统一压到 1ms（切卡直接换），这里不另写降级 */

@media (max-width: 560px) {
  .cv-row-ph { display: none; }
  /* 生词本首屏（docs/41 §3）：今日计划收成一行，开始按钮挪进这张卡；筛选与显示方式一行横滑 */
  /* .pg 的块间距是 32，计划卡和筛选是一组，收到 12 */
  .cv-plan { padding: 10px 10px 10px 14px; gap: var(--mi-sp-3); margin-bottom: calc(var(--mi-sp-3) - var(--mi-sp-8)); }
  .cv-plan-compact { display: flex; align-items: center; gap: var(--mi-sp-2); width: 100%; }
  .cv-plan-sum { display: flex; flex-direction: column; gap: 2px; flex: 1 1 auto; min-width: 0; }
  .cv-plan-sum b { font-weight: 500; }
  .cv-plan-toggle { display: inline-flex; align-items: center; gap: 2px; align-self: flex-start; padding: 0; border: 0; background: none; color: var(--mi-text-3); font: var(--mi-fs-caption) var(--mi-font-family); cursor: pointer; }
  .cv-plan-chev { transform: rotate(90deg); }
  .cv-plan.open .cv-plan-chev { transform: rotate(-90deg); }
  .cv-plan:not(.open) .cv-plan-main, .cv-plan:not(.open) .cv-forecast { display: none; }
  .cv-plan.open .cv-plan-nums { display: none; }
  .cet6-vocab:has(.cv-plan) .cv-head-actions [data-action='start-review'] { display: none; }
  .cet6-vocab > .pg-toolbar { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  .cet6-vocab > .pg-toolbar > * { flex-shrink: 0; }
  .cet6-vocab > .pg-toolbar > .cv-spacer { display: none; }
  .cv-card { padding: var(--mi-sp-6) var(--mi-sp-3); }
  .cv-word { font-size: var(--mi-fs-title); }
  .cv-grade-label kbd { display: none; }
  .cv-counts { gap: 6px; font-size: var(--mi-fs-caption); }
  .cv-review-bar { gap: 6px; }
  /* 当前卡的状态在左边计数里已能看出，窄屏放不下就让给计数 */
  .cv-review-bar > .cv-state { display: none; }
  /* 手机放不下分段控件：换成点一下切换的小按钮；自动发音只留图标 */
  .cv-review-bar > .cv-dir { display: none; }
  .cv-review-bar > .cv-dir-cycle { display: inline-flex; }
  .cv-autospeak span { display: none; }
  .cv-exit-label { display: none; }
  /* 手机：评分栏贴底，单手按 */
  .cv-review { padding-bottom: 96px; }
  .cv-grades-wrap { position: fixed; left: 0; right: 0; bottom: 0; z-index: 5; margin: 0; padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); border-top: 1px solid var(--mi-border); background: var(--mi-card); }
  .cv-grade { min-height: 52px; }
}
</style>
