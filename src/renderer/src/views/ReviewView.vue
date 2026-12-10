<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useContentStore } from '../stores/content'
import { useProgressStore } from '../stores/progress'
import { useSettingsStore } from '../stores/settings'
import { useMistakesStore } from '../stores/mistakes'
import {
  useReviewRunner,
  useReviewPool,
  REVIEW_MIN_SIZE,
  REVIEW_MAX_SIZE,
  normalizeReviewSize,
  type ReviewScope
} from '../lib/review-practice'
import { toast } from '../components/base/toast'
import { PANEL, REVIEW, TITLE, TOAST, ALGO_COURSE, MISTAKES } from '../lib/copy'
import MiTabs from '../components/base/MiTabs.vue'
import type { ReviewStrategy } from '../../../shared/types'
import type { Mistake } from '../../../shared/mistakes'
import { LANG_LABEL } from '../lib/labels'
import { useTodayCounts } from '../lib/use-today-counts'
import { practiseMistakes } from '../lib/mistake-actions'
import MiIcon from '../components/base/MiIcon.vue'
import MiButton from '../components/base/MiButton.vue'
import MiNumberRoll from '../components/base/MiNumberRoll.vue'
import MistakeRow from '../components/domain/MistakeRow.vue'

const router = useRouter()
const content = useContentStore()
const progress = useProgressStore()
const settings = useSettingsStore()
const mistakes = useMistakesStore()

const currentScope = ref<ReviewScope>('all')
const pool = useReviewPool(currentScope)
const runner = useReviewRunner()
const counts = useTodayCounts()
const strategy = computed<ReviewStrategy>(() => (settings.config.learning?.reviewStrategy === 'sprint' ? 'sprint' : 'standard'))
/** 复习节奏原来只能去设置页改，这里的徽标看起来能点却点不了（2026-12-05 学生体验走查）：改成真开关，存的是同一个设置 */
function setStrategy(v: string): void {
  const next: ReviewStrategy = v === 'sprint' ? 'sprint' : 'standard'
  if (next === strategy.value) return
  void settings.update({ learning: { explainMode: settings.config.learning?.explainMode ?? 'text', reviewStrategy: next } })
}
/** 到期课的「课程 · 逾期几天」（docs/40 §4） */
function dueMeta(id: string): string {
  const lang = id.split('-')[0]
  const course = lang === 'algo' ? ALGO_COURSE.CAT_NAV : (LANG_LABEL as Record<string, string>)[lang] ?? ''
  const days = counts.overdueDays.value.get(id) ?? 0
  return [course, days > 0 ? REVIEW.overdue(days) : REVIEW.DUE_TODAY].filter(Boolean).join(' · ')
}
onMounted(() => {
  counts.ensureLoaded()
  if (!mistakes.loaded) void mistakes.load()
})
const dueInScope = computed(() => counts.dueIdsFor(currentScope.value))
const topMistakes = computed(() => mistakes.active.slice(0, 3))

async function onToggleMistakeDone(m: Mistake): Promise<void> {
  const res = await mistakes.apply({ op: 'done', id: m.id, done: true })
  toast(res ? MISTAKES.MARKED_DONE_TOAST : MISTAKES.SAVE_FAILED_TOAST, res ? 'success' : 'error')
}

const scopeList = computed(() => {
  const countOf = (scope: ReviewScope) => {
    return counts.dueIdsFor(scope).length
  }
  return [
    { key: 'all' as ReviewScope, label: REVIEW.ALL_COURSES, count: countOf('all') },
    { key: 'common' as ReviewScope, label: LANG_LABEL.common, count: countOf('common') },
    { key: 'c' as ReviewScope, label: LANG_LABEL.c, count: countOf('c') },
    { key: 'cpp' as ReviewScope, label: LANG_LABEL.cpp, count: countOf('cpp') },
    { key: 'java' as ReviewScope, label: LANG_LABEL.java, count: countOf('java') },
    { key: 'python' as ReviewScope, label: LANG_LABEL.python, count: countOf('python') },
    { key: 'algo' as ReviewScope, label: ALGO_COURSE.CAT_NAV, count: countOf('algo') }
  ]
})

const SIZE_KEY = 'miai:review-size:v1'

function readSize(): number {
  try {
    return normalizeReviewSize(window.localStorage.getItem(SIZE_KEY))
  } catch {
    return REVIEW_MIN_SIZE
  }
}

const size = ref(readSize())

function setSize(n: number): void {
  size.value = normalizeReviewSize(n)
  try {
    window.localStorage.setItem(SIZE_KEY, String(size.value))
  } catch {}
}

const starting = ref(false)

async function start(): Promise<void> {
  if (starting.value) return
  starting.value = true
  try {
    const n = await runner.start(size.value, currentScope.value, dueInScope.value)
    if (n > 0) toast(TOAST.reviewStarted(n), 'success')
    else if (n === 0) toast(REVIEW.EMPTY_POOL, 'warn')
  } finally {
    starting.value = false
  }
}

const firstLearnable = computed(() => {
  if (currentScope.value === 'algo') {
    const l = content.algoBundle.lessons.find((x) => !progress.learnedSet.has(x.id))
    return l ? { id: l.id, title: l.title } : (content.algoBundle?.lessons[0] ? { id: content.algoBundle.lessons[0].id, title: content.algoBundle.lessons[0].title } : null)
  }
  if (currentScope.value !== 'all') {
    const l = content.bundle.lessons.filter((x) => x.lang === currentScope.value).find((x) => content.statusOf(x.id) === 'open')
    return l ? { id: l.id, title: l.title } : null
  }
  const l = content.bundle.lessons.find((x) => content.statusOf(x.id) === 'open')
  return l ? { id: l.id, title: l.title } : null
})

function goLearn(): void {
  if (firstLearnable.value) router.push(`/lesson/${firstLearnable.value.id}`)
}
</script>

<template>
  <div class="page pg">
    <div class="pg-head">
      <div class="review-title-wrap">
        <h1 class="page-title pg-title">{{ TITLE.REVIEW }}</h1>
        <MiTabs
          data-testid="review-strategy"
          :model-value="strategy"
          :aria-label="REVIEW.STRATEGY_LABEL"
          :tabs="[{ key: 'standard', label: REVIEW.STRATEGY_STANDARD }, { key: 'sprint', label: REVIEW.STRATEGY_SPRINT }]"
          @update:model-value="setStrategy"
        />
      </div>
      <MiButton variant="ghost" icon="flag" :title="REVIEW.WRONGBOOK_DESC" @click="router.push('/practice?tab=wrongbook')">
        {{ REVIEW.WRONGBOOK_BTN }}
      </MiButton>
    </div>

    <div class="scope-tabs pg-chips" role="tablist">
      <button
        v-for="s in scopeList"
        :key="s.key"
        type="button"
        class="scope-chip pg-chip"
        :class="{ active: currentScope === s.key }"
        role="tab"
        :aria-selected="currentScope === s.key"
        :title="REVIEW.scopeCount(s.count)"
        @click="currentScope = s.key"
      >
        <span>{{ s.label }}</span>
        <span class="pg-count"><MiNumberRoll :value="s.count" /></span>
      </button>
    </div>

    <div v-if="!settings.config.reviewEnabled" class="pg-empty">
      <MiIcon name="info" :size="24" />
      <p>{{ REVIEW.DISABLED }}</p>
    </div>

    <div v-else-if="pool === null" class="pg-empty" role="status">
      <MiIcon name="refresh" :size="24" />
      <p>{{ REVIEW.LOADING }}</p>
    </div>

    <div v-else-if="pool === 0" class="pg-empty">
      <MiIcon name="book" :size="24" />
      <p>{{ REVIEW.NO_LESSON }}</p>
      <MiButton v-if="firstLearnable" variant="primary" icon="play" @click="goLearn">{{ REVIEW.GO_LEARN }}</MiButton>
    </div>

    <div v-else class="review-start">
      <p class="due-line" data-testid="review-due-line">{{ counts.reviewDueToday.value.length > 0 ? REVIEW.dueStatus(counts.reviewDueToday.value.length, counts.reviewDueTotal.value) : REVIEW.NO_DUE }}</p>
      <ul v-if="dueInScope.length" class="due-list" data-testid="review-due-list">
        <li v-for="id in dueInScope" :key="id">
          <button type="button" class="due-item" @click="router.push(`/lesson/${id}`)">
            <span class="due-title">{{ content.titleOf(id) ?? id }}</span>
            <span class="due-meta">{{ dueMeta(id) }}</span>
          </button>
        </li>
      </ul>
      <div class="size-row" role="group" :aria-label="REVIEW.SIZE_LABEL">
        <button type="button" class="icon-btn step-btn" :disabled="size <= REVIEW_MIN_SIZE" :title="REVIEW.SIZE_DOWN" :aria-label="REVIEW.SIZE_DOWN" @click="setSize(size - 1)"><MiIcon name="minus" /></button>
        <span class="size-num" :title="PANEL.reviewDesc(pool)"><MiNumberRoll :value="size" /><small class="size-unit">{{ REVIEW.SIZE_UNIT }}</small></span>
        <button type="button" class="icon-btn step-btn" :disabled="size >= REVIEW_MAX_SIZE" :title="REVIEW.SIZE_UP" :aria-label="REVIEW.SIZE_UP" @click="setSize(size + 1)"><MiIcon name="plus" /></button>
      </div>
      <MiButton variant="primary" size="lg" icon="repeat" :disabled="starting" @click="start">{{ dueInScope.length > 0 ? REVIEW.START : REVIEW.START_FREE }}</MiButton>
    </div>

    <section v-if="mistakes.active.length > 0" class="mistakes-section pg-section" data-testid="review-mistakes-section">
      <div class="mistakes-section-head">
        <h2 class="pg-section-title">{{ MISTAKES.TITLE }}</h2>
        <button
          type="button"
          class="all-mistakes-link"
          data-testid="review-mistakes-all"
          @click="router.push('/review/mistakes')"
        >
          {{ MISTAKES.allCount(mistakes.active.length) }}
        </button>
      </div>
      <div class="mistakes-list">
        <MistakeRow
          v-for="m in topMistakes"
          :key="m.id"
          :mistake="m"
          @toggle-done="onToggleMistakeDone"
        />
      </div>
      <div class="mistakes-section-foot">
        <MiButton
          variant="secondary"
          data-testid="review-mistakes-practise"
          @click="practiseMistakes(topMistakes)"
        >
          {{ MISTAKES.practiseTop(topMistakes.length) }}
        </MiButton>
      </div>
    </section>
  </div>
</template>

<style scoped>
.page { max-width: var(--mi-page-max); }
.review-title-wrap { display: flex; align-items: baseline; gap: var(--mi-sp-3); flex-wrap: wrap; }
.due-list { display: flex; flex-direction: column; width: 100%; max-width: 520px; margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--mi-border); }
.due-item { display: flex; align-items: baseline; justify-content: space-between; gap: var(--mi-sp-3); width: 100%; padding: var(--mi-sp-2) var(--mi-sp-1); border: 0; border-bottom: 1px solid var(--mi-border); background: transparent; color: var(--mi-text); font: var(--mi-fs-body) var(--mi-font-family); text-align: left; cursor: pointer; }
.due-item:hover { background: var(--mi-blue-light); }
.due-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.due-meta { flex-shrink: 0; color: var(--mi-text-3); font-size: var(--mi-fs-caption); }
.size-unit { margin-left: 2px; color: var(--mi-text-3); font-size: var(--mi-fs-caption); font-weight: 400; }
.review-start { display: flex; flex-direction: column; align-items: center; gap: var(--mi-sp-4); padding: 56px var(--mi-sp-4); }
.size-row { display: flex; align-items: center; gap: var(--mi-sp-4); }
.size-num { min-width: 72px; text-align: center; font-family: var(--mi-font-serif); font-size: var(--mi-fs-title); line-height: 1; color: var(--mi-text); font-variant-numeric: tabular-nums; }
.due-line { margin: 0; font-size: var(--mi-fs-label); color: var(--mi-text-2); }
.mistakes-section { gap: var(--mi-sp-3); }
.mistakes-section-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--mi-sp-3); }
.all-mistakes-link { padding: 0; border: 0; background: transparent; color: var(--mi-blue-ink); font-size: var(--mi-fs-label); cursor: pointer; font-variant-numeric: tabular-nums; }
.all-mistakes-link:hover { text-decoration: underline; }
.mistakes-list { display: flex; flex-direction: column; min-width: 0; }
.mistakes-section-foot { padding-top: var(--mi-sp-2); }
</style>
