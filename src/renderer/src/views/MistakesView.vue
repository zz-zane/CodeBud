<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { MISTAKE_TEXT } from '../../../shared/copy'
import { MISTAKE_KINDS, MISTAKE_LIMITS, type Mistake } from '../../../shared/mistakes'
import MiButton from '../components/base/MiButton.vue'
import MiNumberRoll from '../components/base/MiNumberRoll.vue'
import MiSwitch from '../components/base/MiSwitch.vue'
import { toast } from '../components/base/toast'
import MistakeRow from '../components/domain/MistakeRow.vue'
import { isRemote } from '../lib/asset-base'
import { MISTAKES } from '../lib/copy'
import { today } from '../lib/day-clock'
import { practiseMistakes } from '../lib/mistake-actions'
import {
  countMistakesByKind,
  filterMistakesByKind,
  formatMistakeDate,
  type MistakeKindFilter
} from '../lib/mistake-view'
import { useMistakesStore } from '../stores/mistakes'
import { useSettingsDialogStore } from '../stores/settings-dialog'

const router = useRouter()
const route = useRoute()
const store = useMistakesStore()
const settingsDialog = useSettingsDialogStore()
const remote = isRemote()

const selectedKind = ref<MistakeKindFilter>('all')
const viewingDone = ref(false)

onMounted(() => {
  if (!store.loaded) void store.load()
})

const isAllEmpty = computed(
  () => store.active.length === 0 && store.done.length === 0 && store.file.pending.length === 0
)

const kindCounts = computed(() => countMistakesByKind(store.active))

const filterTabs = computed(() => [
  { key: 'all' as MistakeKindFilter, label: MISTAKES.ALL, count: store.active.length },
  ...MISTAKE_KINDS.map((k) => ({
    key: k as MistakeKindFilter,
    label: MISTAKE_TEXT.KIND[k],
    count: kindCounts.value[k]
  }))
])

const visibleList = computed(() => {
  if (viewingDone.value) return store.done
  return filterMistakesByKind(store.active, selectedKind.value)
})

const topMistakes = computed(() => store.active.slice(0, 3))
const topCount = computed(() => topMistakes.value.length)

const sortedLabel = computed(() => {
  const s = store.file.sorted
  if (!s) return ''
  return MISTAKES.sortedSummary(formatMistakeDate(s.at, today.value), s.count)
})

function selectKind(key: MistakeKindFilter): void {
  viewingDone.value = false
  selectedKind.value = key
}

function toggleDoneView(): void {
  viewingDone.value = !viewingDone.value
}

function practiseTop(): void {
  if (topMistakes.value.length > 0) practiseMistakes(topMistakes.value)
}

async function onToggleDone(m: Mistake): Promise<void> {
  const nextDone = !viewingDone.value
  const res = await store.apply({ op: 'done', id: m.id, done: nextDone })
  if (!res) {
    toast(MISTAKES.SAVE_FAILED_TOAST, 'error')
    return
  }
  toast(nextDone ? MISTAKES.MARKED_DONE_TOAST : MISTAKES.RESTORED_TOAST, 'success')
  if (viewingDone.value && store.done.length === 0) viewingDone.value = false
}

async function onToggleAuto(on: boolean): Promise<void> {
  const res = await store.apply({ op: 'auto', on })
  if (!res) toast(MISTAKES.SAVE_FAILED_TOAST, 'error')
}

async function onSortNow(): Promise<void> {
  if (store.sorting) return
  const r = await store.sort()
  if (r.ok) {
    toast(MISTAKES.sortOk(r.file.sorted?.count ?? 0), 'success')
    return
  }
  if (r.reason === 'no-key') {
    toast(MISTAKES.SORT_NO_KEY, 'warn', 4500, {
      label: MISTAKES.SORT_OPEN_SETTINGS,
      run: () => settingsDialog.openSettings('ai')
    })
  } else if (r.reason === 'empty') {
    toast(MISTAKES.SORT_EMPTY, 'info')
  } else if (r.reason === 'bad-response') {
    toast(MISTAKES.SORT_BAD_RESPONSE, 'error')
  } else {
    toast(MISTAKES.SORT_NETWORK, 'error')
  }
}
</script>

<template>
  <div class="mistakes-page pg" data-testid="mistakes-page">
    <header class="mistakes-head">
      <div class="head-left">
        <button type="button" class="back-link" @click="router.push('/review')">
          {{ MISTAKES.BACK_REVIEW }}
        </button>
        <h1 class="pg-title">{{ MISTAKES.TITLE }}</h1>
      </div>
      <MiButton
        v-if="topCount > 0"
        variant="primary"
        data-testid="mistakes-practise-top"
        @click="practiseTop"
      >
        {{ MISTAKES.practiseTop(topCount) }}
      </MiButton>
    </header>

    <div v-if="!isAllEmpty" class="filter-bar">
      <div class="pg-chips" role="tablist" :aria-label="MISTAKES.FILTER_ARIA">
        <button
          v-for="tab in filterTabs"
          :key="tab.key"
          type="button"
          class="pg-chip"
          :class="{ active: !viewingDone && selectedKind === tab.key }"
          role="tab"
          :aria-selected="!viewingDone && selectedKind === tab.key"
          @click="selectKind(tab.key)"
        >
          <span>{{ tab.label }}</span>
          <span class="pg-count"><MiNumberRoll :value="tab.count" /></span>
        </button>
      </div>

      <button
        v-if="store.done.length > 0 || viewingDone"
        type="button"
        class="done-toggle"
        :class="{ active: viewingDone }"
        :aria-pressed="viewingDone"
        data-testid="mistakes-done-toggle"
        @click="toggleDoneView"
      >
        {{ MISTAKES.doneToggle(store.done.length) }}
      </button>
    </div>

    <div v-if="store.loaded && isAllEmpty" class="empty-card" data-testid="mistakes-empty">
      <p class="empty-desc">{{ MISTAKES.EMPTY_DESC }}</p>
      <MiButton variant="primary" @click="router.push('/playground')">
        {{ MISTAKES.GO_CODE }}
      </MiButton>
    </div>

    <div v-else-if="visibleList.length > 0" class="mistakes-list" data-testid="mistakes-list">
      <MistakeRow
        v-for="m in visibleList"
        :key="m.id"
        :mistake="m"
        :is-done="viewingDone"
        :start-open="route.query.open === m.id"
        @toggle-done="onToggleDone"
      />
    </div>

    <p v-else-if="store.loaded" class="filtered-empty">
      {{ viewingDone ? MISTAKES.EMPTY_DONE : MISTAKES.EMPTY_KIND }}
    </p>

    <footer v-if="!isAllEmpty" class="mistakes-footer" data-testid="mistakes-footer">
      <span class="footer-note">
        {{ MISTAKES.footerLimit(MISTAKE_LIMITS.samples, MISTAKE_LIMITS.items) }}
      </span>
      <div class="footer-right">
        <span v-if="store.file.pending.length > 0" class="pending-group">
          <span>{{ MISTAKES.pendingCount(store.file.pending.length) }}</span>
          <MiButton
            v-if="!remote"
            variant="secondary"
            size="sm"
            :loading="store.sorting"
            data-testid="mistakes-sort-now"
            @click="onSortNow"
          >
            {{ store.sorting ? MISTAKES.SORTING : MISTAKES.SORT_NOW }}
          </MiButton>
        </span>
        <span v-else-if="sortedLabel" class="sorted-note">{{ sortedLabel }}</span>
        <div v-if="!remote" class="auto-group">
          <span class="auto-label">{{ MISTAKES.AUTO_SORT }}</span>
          <MiSwitch
            :model-value="store.file.auto"
            :aria-label="MISTAKES.AUTO_SORT"
            @update:model-value="onToggleAuto"
          />
        </div>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.mistakes-page {
  gap: var(--mi-sp-6);
}

.mistakes-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--mi-sp-3);
  flex-wrap: wrap;
}

.head-left {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--mi-sp-1);
}

.back-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--mi-text-3);
  font-size: var(--mi-fs-caption);
  line-height: var(--mi-lh-caption);
  cursor: pointer;
}

.back-link:hover {
  color: var(--mi-text);
}

.filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--mi-sp-3);
  flex-wrap: wrap;
}

.done-toggle {
  height: var(--mi-ctl-sm);
  padding: 0 var(--mi-sp-3);
  border: 0;
  border-radius: var(--mi-radius-ctl);
  background: transparent;
  color: var(--mi-text-3);
  font-size: var(--mi-fs-label);
  cursor: pointer;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.done-toggle:hover {
  background: var(--cds-fill-ghost-hover);
  color: var(--mi-text);
}

.done-toggle.active {
  background: var(--mi-blue-light);
  color: var(--mi-text);
  font-weight: 500;
}

.mistakes-list {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.empty-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--mi-sp-4);
  max-width: 440px;
  padding: var(--mi-sp-6);
  border: 1px solid var(--mi-border);
  border-radius: var(--mi-radius-lg);
  background: var(--mi-card);
}

.empty-desc {
  margin: 0;
  font-size: var(--mi-fs-body);
  line-height: var(--mi-lh-body);
  color: var(--mi-text-2);
}

.filtered-empty {
  margin: 0;
  padding: var(--mi-sp-8) 0;
  font-size: var(--mi-fs-label);
  color: var(--mi-text-3);
}

.mistakes-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--mi-sp-3) var(--mi-sp-6);
  flex-wrap: wrap;
  padding-top: var(--mi-sp-2);
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-3);
}

.footer-right {
  display: flex;
  align-items: center;
  gap: var(--mi-sp-4);
  flex-wrap: wrap;
}

.pending-group,
.auto-group {
  display: inline-flex;
  align-items: center;
  gap: var(--mi-sp-2);
}

.auto-label {
  color: var(--mi-text);
  font-size: var(--mi-fs-caption);
}

@media (max-width: 768px) {
  .mistakes-head {
    align-items: flex-start;
  }

  .mistakes-footer {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
