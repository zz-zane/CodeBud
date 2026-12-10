<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { MISTAKE_TEXT } from '../../../../shared/copy'
import type { Mistake } from '../../../../shared/mistakes'
import { isRemote } from '../../lib/asset-base'
import { MISTAKES } from '../../lib/copy'
import { today } from '../../lib/day-clock'
import { LANG_LABEL } from '../../lib/labels'
import { askAboutMistake, practiseMistakes } from '../../lib/mistake-actions'
import { collapsedDiffParts, contextLines, formatMistakeDate } from '../../lib/mistake-view'
import MiButton from '../base/MiButton.vue'
import MiRichText from '../base/MiRichText.vue'

const props = defineProps<{
  mistake: Mistake
  isDone?: boolean
  /** 从报错卡片点过来：一进来就展开并滚到眼前 */
  startOpen?: boolean
}>()

const emit = defineEmits<{
  'toggle-done': [mistake: Mistake]
}>()

const open = ref(props.startOpen)
const detailMounted = ref(Boolean(props.startOpen))
function toggleOpen(): void {
  open.value = !open.value
  if (open.value) detailMounted.value = true
}
const root = ref<HTMLElement>()
onMounted(() => { if (props.startOpen) root.value?.scrollIntoView({ block: 'center' }) })
const remote = isRemote()

// 优先看有正确写法对照的那次；刚犯、还没改好的没有对照
const sample = computed(() => props.mistake.samples.find((s) => s.fixed !== null) ?? props.mistake.samples[0] ?? null)
const kindLabel = computed(() => MISTAKE_TEXT.KIND[props.mistake.kind])
const langLabel = computed(() => LANG_LABEL[props.mistake.lang] ?? props.mistake.lang)
const dateLabel = computed(() => formatMistakeDate(props.mistake.lastAt, today.value))
const previewParts = computed(() =>
  sample.value ? collapsedDiffParts(sample.value.wrong, sample.value.fixed) : []
)
const detailLines = computed(() => (sample.value ? contextLines(sample.value) : []))
const showWhyInHead = computed(() => open.value && Boolean(props.mistake.why))
</script>

<template>
  <div ref="root" class="mistake-row" :class="{ open }" data-testid="mistake-row">
    <button
      type="button"
      class="row-head"
      :aria-expanded="open"
      @click="toggleOpen"
    >
      <span class="col-name">
        <span class="mistake-name">{{ mistake.name }}</span>
        <span class="mistake-kind">{{ kindLabel }}</span>
      </span>

      <span class="col-mid">
        <MiRichText v-if="showWhyInHead" class="mistake-why" :text="mistake.why" />
        <code v-else-if="previewParts.length" class="code-preview">
          <span
            v-for="(part, idx) in previewParts"
            :key="idx"
            :class="part.kind === 'same' ? 'diff-same' : `diff-${part.kind}`"
          >{{ part.text }}</span>
        </code>
      </span>

      <span class="col-meta">
        <span class="col-lang">{{ langLabel }}</span>
        <span class="col-count">
          <strong class="count-num">{{ mistake.count }}</strong>
          <span class="count-unit">{{ MISTAKES.TIMES_UNIT }}</span>
        </span>
        <span class="col-date">{{ dateLabel }}</span>
      </span>
    </button>

    <div class="mi-collapse" :class="{ 'is-open': open }" :inert="!open || undefined">
      <div class="mi-collapse-inner">
        <div v-if="detailMounted" class="row-detail" data-testid="mistake-detail">
          <div v-if="sample" class="code-box" role="region" :aria-label="MISTAKES.CODE_CONTEXT_ARIA">
            <div
              v-for="line in detailLines"
              :key="line.lineNo"
              class="code-line"
              :class="{ target: line.isTarget }"
            >
              <span class="line-no" aria-hidden="true">{{ line.lineNo }}</span>
              <code v-if="line.isTarget && line.parts" class="line-code">
                <span
                  v-for="(part, idx) in line.parts"
                  :key="idx"
                  :class="part.kind === 'same' ? 'diff-same' : `diff-${part.kind}`"
                >{{ part.text }}</span>
              </code>
              <code v-else class="line-code">{{ line.text }}</code>
            </div>
          </div>

          <div class="detail-actions">
            <MiButton variant="secondary" size="sm" @click="practiseMistakes([mistake])">
              {{ MISTAKES.PRACTISE_SIMILAR }}
            </MiButton>
            <MiButton variant="ghost" size="sm" @click="askAboutMistake(mistake)">
              {{ MISTAKES.ASK_AI }}
            </MiButton>
            <!-- 14 天没犯自动归到「已改掉」的没有「放回来」：再犯时会自己回来 -->
            <MiButton
              v-if="!remote && (!isDone || mistake.doneAt)"
              variant="ghost"
              size="sm"
              data-testid="mistake-toggle-done"
              @click="emit('toggle-done', mistake)"
            >
              {{ isDone ? MISTAKES.RESTORE_DONE : MISTAKES.MARK_DONE }}
            </MiButton>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mistake-row {
  border-bottom: 1px solid var(--mi-border);
  min-width: 0;
}

.row-head {
  display: grid;
  grid-template-columns: 152px minmax(0, 1fr) 216px;
  column-gap: var(--mi-sp-4);
  align-items: center;
  width: 100%;
  padding: var(--mi-sp-4) 0;
  border: 0;
  background: transparent;
  color: var(--mi-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color var(--mi-dur-fast) var(--mi-ease);
}

.row-head:hover {
  background: color-mix(in srgb, var(--cds-fill-ghost-hover) 55%, transparent);
}

.col-name {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.mistake-name {
  font-size: var(--mi-fs-body);
  font-weight: 500;
  line-height: var(--mi-lh-label);
  color: var(--mi-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mistake-kind {
  font-size: var(--mi-fs-caption);
  font-weight: 400;
  line-height: var(--mi-lh-caption);
  color: var(--mi-text-3);
}

.col-mid {
  min-width: 0;
  display: flex;
  align-items: center;
}

.code-preview {
  display: block;
  max-width: 100%;
  font-family: var(--mi-code);
  font-size: var(--mi-fs-body);
  line-height: var(--mi-lh-body);
  color: var(--mi-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mistake-why {
  font-size: var(--mi-fs-body);
  line-height: var(--mi-lh-body);
  color: var(--mi-text);
  word-break: break-word;
}

.diff-wrong {
  background: var(--mi-error-fill);
  color: var(--mi-error-deep);
  text-decoration: underline wavy var(--mi-error-deep);
  text-underline-offset: 3px;
  border-radius: 3px;
  padding: 1px 4px;
}

.diff-right {
  background: var(--mi-success-fill);
  color: var(--mi-success-deep);
  border-radius: 3px;
  padding: 1px 4px;
}

.diff-wrong + .diff-right {
  margin-left: 4px;
}

.col-meta {
  display: grid;
  grid-template-columns: 60px 56px 84px;
  column-gap: var(--mi-sp-2);
  align-items: baseline;
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-3);
  font-variant-numeric: tabular-nums;
}

.col-lang {
  text-align: left;
  white-space: nowrap;
}

.col-count {
  text-align: right;
  white-space: nowrap;
}

.count-num {
  font-weight: 500;
  color: var(--mi-text);
}

.count-unit {
  margin-left: 2px;
}

.col-date {
  text-align: right;
  white-space: nowrap;
}

.row-detail {
  padding: 0 0 var(--mi-sp-4) calc(152px + var(--mi-sp-4));
  display: flex;
  flex-direction: column;
  gap: var(--mi-sp-3);
  min-width: 0;
}

.code-box {
  background: var(--mi-blue-light);
  border-radius: var(--mi-radius);
  padding: var(--mi-sp-3) var(--mi-sp-4);
  overflow-x: auto;
  max-width: 100%;
}

.code-line {
  display: flex;
  align-items: baseline;
  gap: var(--mi-sp-4);
  font-family: var(--mi-code);
  font-size: var(--mi-fs-body);
  line-height: 1.7;
  min-width: max-content;
}

.line-no {
  width: 24px;
  flex-shrink: 0;
  text-align: right;
  color: var(--mi-text-3);
  font-size: var(--mi-fs-caption);
  font-variant-numeric: tabular-nums;
  user-select: none;
}

.line-code {
  font-family: inherit;
  white-space: pre;
  color: var(--mi-text);
}

.detail-actions {
  display: flex;
  align-items: center;
  gap: var(--mi-sp-2);
  flex-wrap: wrap;
}

@media (max-width: 768px) {
  .row-head {
    grid-template-columns: minmax(0, 1fr) auto;
    row-gap: var(--mi-sp-2);
    column-gap: var(--mi-sp-2);
    align-items: start;
    padding: var(--mi-sp-3) 0;
  }

  .col-name {
    grid-column: 1;
    grid-row: 1;
  }

  .col-meta {
    grid-column: 2;
    grid-row: 1;
    display: flex;
    align-items: baseline;
    gap: var(--mi-sp-2);
  }

  .col-mid {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .row-detail {
    padding-left: 0;
  }

  .code-box {
    padding: var(--mi-sp-3);
  }

  .code-line {
    gap: var(--mi-sp-3);
  }
}
</style>
