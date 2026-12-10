<script setup lang="ts">
/**
 * 四六级错题集（docs/40 §1，Figma 画框 21 / 22）。错题从已交卷记录现算；重做在同页切到 CetWrongDrill。
 * 重做期间路由带 review=1（与生词本翻卡同一约定：手机底栏让位给作答区）。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { stemOf, type CetLevel } from '../../../shared/cet6'
import { CET_WRONG_TYPES, drillQueue, submittedExamKey, type CetWrongItem, type CetWrongType } from '../../../shared/cet6-wrong'
import { useCetWrongStore } from '../stores/cet-wrong'
import { useCetStore } from '../stores/cet6'
import { isRemote } from '../lib/asset-base'
import { CET_WRONG, CET6 } from '../lib/copy'
import MiButton from '../components/base/MiButton.vue'
import MiIcon from '../components/base/MiIcon.vue'
import MiTabs from '../components/base/MiTabs.vue'
import CetWrongDrill from '../components/cet6/CetWrongDrill.vue'

const DRILL_SIZE = 10
const route = useRoute()
const router = useRouter()
const remote = isRemote()
const level = computed<CetLevel>(() => (route.meta.cetLevel === 'cet4' ? 'cet4' : 'cet6'))
const wrong = computed(() => useCetWrongStore(level.value))
const cet = computed(() => useCetStore(level.value))

const WRONG_STEP = 60
const wrongLimit = ref(WRONG_STEP)
const filter = ref<CetWrongType | null>(null)
const items = computed(() => wrong.value.items)
const shown = computed(() => (filter.value ? items.value.filter((i) => i.type === filter.value) : items.value))
const countsByType = computed<Record<CetWrongType, number>>(() => {
  const c = { listening: 0, 'word-bank': 0, matching: 0, reading: 0 }
  for (const i of items.value) c[i.type]++
  return c
})
const countOf = (t: CetWrongType): number => countsByType.value[t]
const paperCount = computed(() => wrong.value.papers.length)
const pct = (t: CetWrongType): number => {
  const { correct, total } = wrong.value.accuracy[t]
  return total ? Math.round((correct / total) * 100) : 0
}
/** 列表里那一行写什么：选词填空只有「第 N 题」，听力题干多是占位「Question N」—— 换成选项预览，一眼认得出是哪题 */
function previewOf(i: CetWrongItem): string {
  if (i.question.kind === 'word-bank') return CET_WRONG.blank(i.question.number)
  return stemOf(i.section, i.question, true) || (i.question.options ?? []).slice(0, 2).map((o) => `${o.key}) ${o.text}`).join(' / ')
}
const needsAudio = (i: CetWrongItem): boolean => i.type === 'listening' && !cet.value.media.ok
const visibleRows = computed(() =>
  shown.value.slice(0, wrongLimit.value).map((item) => ({ item, preview: previewOf(item), needAudio: needsAudio(item) }))
)
watch([filter, level], () => { wrongLimit.value = WRONG_STEP })
/** 能重做的题：没设听力目录时听力题不进「连续重做」「练 X」（点进去只有一条没声音的播放条） */
const playable = computed(() => items.value.filter((i) => !needsAudio(i)))
const playableShown = computed(() => shown.value.filter((i) => !needsAudio(i)))

const drill = ref<CetWrongItem[] | null>(null)
function startDrill(list: CetWrongItem[]): void {
  if (list.length === 0) return
  drill.value = list
  void router.replace({ query: { ...route.query, review: '1' } })
}
function exitDrill(): void {
  drill.value = null
  const query = { ...route.query }
  delete query.review
  void router.replace({ query })
}

onMounted(() => void wrong.value.load())
watch(level, () => {
  drill.value = null
  filter.value = null
  void wrong.value.load()
})
// 手机或另一台设备交了卷（含草稿→已交卷）：已交卷集合变了就把新卷载进来
watch(() => submittedExamKey(cet.value.records), () => void wrong.value.ensureExams())
</script>

<template>
  <div v-if="drill" class="pg cw-page">
    <CetWrongDrill :items="drill" :level="level" @exit="exitDrill" />
  </div>

  <div v-else class="pg cw-page">
    <div class="pg-head">
      <div class="cw-title-group">
        <button type="button" class="cw-back" @click="router.push(`/${level}`)"><MiIcon name="arrow-left" :size="14" />{{ CET_WRONG.BACK }}</button>
        <div class="cw-title-row">
          <h1 class="page-title pg-title">{{ CET_WRONG.TITLE }}</h1>
          <MiTabs
            :model-value="level"
            :aria-label="CET6.LEVEL_LABEL"
            :tabs="[{ key: 'cet4', label: CET6.LEVEL_CET4 }, { key: 'cet6', label: CET6.LEVEL_CET6 }]"
            @update:model-value="(l) => l !== level && router.replace(`/${l}/wrong`)"
          />
        </div>
      </div>
      <MiButton v-if="playableShown.length" class="cw-cta-desk" variant="primary" data-action="drill-all" @click="startDrill(drillQueue(playable, DRILL_SIZE, filter))">
        {{ CET_WRONG.drillN(Math.min(DRILL_SIZE, playableShown.length)) }}
      </MiButton>
    </div>

    <p v-if="wrong.loading && !paperCount" class="pg-meta">{{ CET_WRONG.LOADING }}</p>

    <Transition name="mi-tab-fade" mode="out-in">
      <div v-if="!(wrong.loading && !paperCount)" :key="level" class="cw-tab-body">
        <section v-if="paperCount" class="cw-acc">
        <div class="cw-acc-head">
          <p class="cw-acc-title">{{ CET_WRONG.ACC_TITLE }}</p>
          <p class="cw-acc-sub">{{ CET_WRONG.accFrom(paperCount) }}</p>
        </div>
        <div class="cw-stats">
          <div v-for="t in CET_WRONG_TYPES" :key="t" class="cw-stat" :class="{ weak: t === wrong.weakest }">
            <div class="cw-stat-head"><span>{{ CET_WRONG.TYPE[t] }}</span><b>{{ pct(t) }}%</b></div>
            <div class="cw-track"><span :style="{ width: `${pct(t)}%` }" /></div>
          </div>
        </div>
        <MiButton
          v-if="wrong.weakest && playable.some((i) => i.type === wrong.weakest)"
          variant="secondary"
          size="sm"
          data-action="drill-weakest"
          @click="startDrill(drillQueue(playable, DRILL_SIZE, wrong.weakest))"
        >
          {{ CET_WRONG.drillType(CET_WRONG.TYPE[wrong.weakest]) }}
        </MiButton>
      </section>

      <div v-if="items.length" class="cw-filters" role="toolbar" :aria-label="CET_WRONG.FILTER_LABEL">
        <button type="button" class="cw-chip" :class="{ on: filter === null }" @click="filter = null">{{ CET_WRONG.ALL }} {{ items.length }}</button>
        <button v-for="t in CET_WRONG_TYPES" :key="t" type="button" class="cw-chip" :class="{ on: filter === t }" :disabled="!countOf(t)" @click="filter = t">
          {{ CET_WRONG.TYPE[t] }} {{ countOf(t) }}
        </button>
        <span class="cw-spacer" />
        <span v-if="wrong.mastered" class="pg-meta">{{ CET_WRONG.mastered(wrong.mastered) }}</span>
      </div>

      <ul v-if="shown.length" class="cw-list">
        <li v-for="{ item: i, preview, needAudio } in visibleRows" :key="`${i.exam.id}-${i.question.id}`" class="cw-item">
          <div class="cw-body">
            <div class="cw-meta-row">
              <span class="cw-meta">{{ CET_WRONG.meta(i.exam.title, CET_WRONG.TYPE[i.type], i.question.number) }}</span>
              <span class="cw-badge">{{ CET_WRONG.misses(i.misses) }}</span>
            </div>
            <p class="cw-stem">{{ preview }}</p>
          </div>
          <div class="cw-actions">
            <template v-if="needAudio">
              <span class="cw-note" :class="{ 'cw-note-aside': !remote }">{{ remote ? CET_WRONG.NEED_AUDIO_REMOTE : CET_WRONG.NEED_AUDIO }}</span>
              <MiButton v-if="!remote" size="sm" variant="secondary" @click="cet.pickMediaRoot()">{{ CET_WRONG.PICK_DIR }}</MiButton>
            </template>
            <MiButton v-else size="sm" variant="secondary" data-action="redo" @click="startDrill([i])">{{ CET_WRONG.REDO }}</MiButton>
          </div>
        </li>
      </ul>
      <MiButton v-if="shown.length > wrongLimit" variant="secondary" class="cw-more" data-action="show-more" @click="wrongLimit += WRONG_STEP">
        {{ CET_WRONG.showMore(shown.length - wrongLimit) }}
      </MiButton>
      <p v-if="!shown.length" class="cw-empty">{{ !items.length ? (wrong.mastered ? CET_WRONG.ALL_MASTERED : CET_WRONG.EMPTY) : CET_WRONG.EMPTY_FILTERED }}</p>

      <p v-if="items.length" class="pg-meta">{{ CET_WRONG.FOOT }}</p>
        <div v-if="playableShown.length" class="cw-cta-mobile">
          <MiButton variant="primary" data-action="drill-all-mobile" @click="startDrill(drillQueue(playable, DRILL_SIZE, filter))">{{ CET_WRONG.drillN(Math.min(DRILL_SIZE, playableShown.length)) }}</MiButton>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.cw-page { gap: var(--mi-sp-6); }
.cw-tab-body { display: flex; flex-direction: column; gap: var(--mi-sp-6); }
.cw-title-group { display: flex; flex-direction: column; gap: var(--mi-sp-1); }
.cw-back { display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; padding: 0; border: 0; background: transparent; color: var(--mi-text-3); font: var(--mi-fs-label) var(--mi-font-family); cursor: pointer; }
.cw-back:hover { color: var(--mi-text); }
.cw-title-row { display: flex; align-items: center; gap: var(--mi-sp-3); flex-wrap: wrap; }
.cw-acc { display: flex; align-items: center; gap: var(--mi-sp-6); flex-wrap: wrap; padding: var(--mi-sp-4) var(--mi-sp-4); border: 1px solid var(--mi-border); border-radius: var(--mi-radius-lg); background: var(--mi-card); }
.cw-acc-head p { margin: 0; }
.cw-acc-title { font-size: var(--mi-fs-label); font-weight: 500; }
.cw-acc-sub { color: var(--mi-text-3); font-size: var(--mi-fs-caption); }
.cw-stats { display: flex; flex: 1 1 auto; flex-wrap: wrap; gap: var(--mi-sp-3) var(--mi-sp-6); }
.cw-stat { display: flex; flex-direction: column; gap: 6px; width: 120px; }
.cw-stat-head { display: flex; gap: 6px; color: var(--mi-text-2); font-size: var(--mi-fs-label); }
.cw-stat-head b { color: var(--mi-text); font-weight: 500; font-variant-numeric: tabular-nums; }
.cw-stat.weak .cw-stat-head, .cw-stat.weak .cw-stat-head b { color: var(--mi-blue-deep); font-weight: 500; }
.cw-track { height: 6px; border-radius: 3px; background: var(--mi-border); overflow: hidden; }
.cw-track span { display: block; height: 100%; border-radius: 3px; background: color-mix(in srgb, var(--mi-text-3) 70%, transparent); }
.cw-stat.weak .cw-track span { background: var(--mi-blue-deep); }
.cw-filters { display: flex; align-items: center; gap: var(--mi-sp-1); flex-wrap: wrap; }
.cw-chip { padding: 4px 12px; border: 0; border-radius: 8px; background: transparent; color: var(--mi-text-2); font: var(--mi-fs-label) var(--mi-font-family); cursor: pointer; white-space: nowrap; }
.cw-chip:hover:not(:disabled) { background: var(--mi-blue-light); }
.cw-chip.on { background: var(--mi-border); color: var(--mi-text); font-weight: 500; }
.cw-chip:disabled { opacity: 0.45; cursor: default; }
.cw-spacer { flex: 1 1 0; }
.cw-list { margin: 0; padding: 0; list-style: none; }
.cw-more { align-self: center; }
.cw-item { display: flex; align-items: center; gap: var(--mi-sp-4); padding: var(--mi-sp-3) var(--mi-sp-1); border-bottom: 1px solid var(--mi-border); }
.cw-body { display: flex; flex: 1 1 auto; flex-direction: column; gap: 6px; min-width: 0; }
.cw-meta-row { display: flex; align-items: center; gap: var(--mi-sp-2); flex-wrap: wrap; }
.cw-meta { color: var(--mi-text-3); font-size: var(--mi-fs-caption); }
.cw-badge { padding: 1px 8px; border-radius: 999px; background: var(--mi-warn-fill); color: var(--mi-warn-deep); font-size: var(--mi-fs-caption); }
.cw-stem { display: -webkit-box; margin: 0; overflow: hidden; font-family: var(--mi-font-serif); font-size: var(--mi-fs-body); line-height: 1.5; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.cw-actions { display: flex; flex-shrink: 0; align-items: center; gap: var(--mi-sp-2); }
.cw-note { color: var(--mi-warn-deep); font-size: var(--mi-fs-caption); }
.cw-empty { padding: var(--mi-sp-8) 0; color: var(--mi-text-3); text-align: center; }
.cw-cta-mobile { display: none; }
@media (max-width: 560px) {
  .cw-page { gap: var(--mi-sp-4); }
  /* 手机顶栏自带返回键，这里不再重复 */
  .cw-back { display: none; }
  .cw-acc { padding: var(--mi-sp-3) var(--mi-sp-4); }
  .cw-stats { gap: var(--mi-sp-3) var(--mi-sp-4); }
  .cw-filters { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  /* 窄屏：有「选择目录」按钮时说明让位给按钮；手机上没有按钮，说明就是唯一的提示，不能藏 */
  .cw-note-aside { display: none; }
  /* 手机：主按钮贴底，单手按（Figma 画框 22） */
  .cw-cta-desk { display: none; }
  .cw-cta-mobile { position: sticky; bottom: 0; display: flex; margin-inline: calc(-1 * var(--mi-sp-4)); padding: var(--mi-sp-4) var(--mi-sp-4) var(--mi-sp-3); background: linear-gradient(to top, var(--mi-canvas) 72%, transparent); }
  .cw-cta-mobile > * { flex: 1 1 auto; min-height: 46px; }
}
</style>
