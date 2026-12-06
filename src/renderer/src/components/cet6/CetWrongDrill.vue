<script setup lang="ts">
/**
 * 错题重做（docs/40 §1，Figma 画框 23）：逐题作答、当场判分。答对 → 记进 mastered 移出错题集；答错 → 标出正确答案、
 * 展开解析，这题留下、错误次数 +1。题目和原文都取自原卷，不另做一套做题页。
 */
import { computed, ref, watch } from 'vue'
import { isRight, listeningTranscript, mediaUrl, paragraphs, usableExplanation, type CetLevel } from '../../../../shared/cet6'
import type { CetWrongItem } from '../../../../shared/cet6-wrong'
import { useCetWrongStore } from '../../stores/cet-wrong'
import { useCetStore } from '../../stores/cet6'
import { assetBase } from '../../lib/asset-base'
import { CET_WRONG, CET6 } from '../../lib/copy'
import MiButton from '../base/MiButton.vue'
import MiIcon from '../base/MiIcon.vue'
import Cet6AudioBar from './Cet6AudioBar.vue'

const props = defineProps<{ items: CetWrongItem[]; level: CetLevel }>()
const emit = defineEmits<{ exit: [] }>()
const wrong = useCetWrongStore(props.level)
const cet = useCetStore(props.level)

const pos = ref(0)
const picked = ref<string | null>(null)
const rightCount = ref(0)
const finished = ref(false)
const showPassage = ref(false)

const item = computed(() => props.items[pos.value])
const q = computed(() => item.value.question)
const isListening = computed(() => item.value.type === 'listening')
const block = computed(() => item.value.section.blocks?.find((b) => b.id === q.value.blockId))
// 听力原文和做题页同一个取法：有的卷只有机器转写稿（transcriptDraft，2026-06 两套），直接读 transcript 会是空的
const passage = computed(() => {
  const b = block.value
  return b ? paragraphs(isListening.value ? listeningTranscript(b) : b.text ?? '') : []
})
const single = computed(() => props.items.length === 1)
const audioSrc = computed(() => {
  const src = item.value.section.audio?.src
  return isListening.value && cet.media.ok && src ? mediaUrl(src, assetBase()[props.level]) : ''
})
const answered = computed(() => picked.value !== null)
const correct = computed(() => answered.value && isRight(q.value, picked.value ?? ''))
const explanation = computed(() => usableExplanation(q.value))
const answerKey = computed(() => String(q.value.answer ?? '').toUpperCase())

/** 选词填空的题干只是「第 N 题」，原文默认展开；听力原文要答完才给看（先听再看） */
watch(pos, () => {
  picked.value = null
  showPassage.value = item.value.type === 'word-bank'
}, { immediate: true })

async function choose(key: string): Promise<void> {
  if (answered.value) return
  picked.value = key
  const ok = isRight(q.value, key)
  if (ok) rightCount.value++
  await wrong.settle(item.value, ok)
}

function next(): void {
  if (pos.value < props.items.length - 1) pos.value++
  else if (single.value) emit('exit') // 单题重做：答完直接回列表，不再多一页「本轮 1 题」
  else finished.value = true
}

function optionState(key: string): string {
  if (!answered.value) return ''
  if (key.toUpperCase() === answerKey.value) return 'is-right'
  return key === picked.value ? 'is-wrong' : 'is-dim'
}
</script>

<template>
  <div class="wd">
    <div class="wd-top">
      <button type="button" class="wd-link" data-action="exit-drill" @click="emit('exit')"><MiIcon name="arrow-left" :size="14" />{{ CET_WRONG.EXIT }}</button>
      <span class="wd-spacer" />
      <span v-if="!finished && !single" class="wd-count">{{ CET_WRONG.progress(pos + 1, items.length) }}</span>
    </div>
    <div class="wd-progress" aria-hidden="true"><span :style="{ width: `${((finished ? items.length : pos) / items.length) * 100}%` }" /></div>

    <section v-if="finished" class="wd-done" aria-live="polite">
      <MiIcon name="circle-check" :size="32" />
      <p class="wd-done-title">{{ CET_WRONG.summary(rightCount, items.length) }}</p>
      <MiButton variant="primary" data-action="finish-drill" @click="emit('exit')">{{ CET_WRONG.FINISH }}</MiButton>
    </section>

    <template v-else>
      <section :key="`${item.exam.id}-${q.id}`" class="wd-card">
        <p class="wd-meta">{{ CET_WRONG.meta(item.exam.title, CET_WRONG.TYPE[item.type], q.number) }}</p>
        <Cet6AudioBar v-if="isListening" :src="audioSrc" :tip="audioSrc ? '' : CET6.MEDIA_MISSING" />
        <div v-if="passage.length" class="wd-passage-wrap">
          <button v-if="!isListening || answered" type="button" class="wd-link wd-toggle" data-action="toggle-passage" @click="showPassage = !showPassage">
            {{ showPassage ? CET_WRONG.HIDE_PASSAGE : isListening ? CET_WRONG.SHOW_TRANSCRIPT : CET_WRONG.SHOW_PASSAGE }}
          </button>
          <div v-if="showPassage" class="wd-passage">
            <p v-for="(para, i) in passage" :key="i">{{ para }}</p>
          </div>
        </div>
        <p class="wd-stem">{{ q.kind === 'word-bank' ? CET_WRONG.blank(q.number) : `${q.number}. ${q.stem}` }}</p>
        <div class="wd-options" :class="{ grid: q.kind !== 'single-choice' }">
          <button
            v-for="o in q.options ?? []"
            :key="o.key"
            type="button"
            class="wd-opt"
            :class="optionState(o.key)"
            :disabled="answered"
            :data-key="o.key"
            @click="choose(o.key)"
          >
            <span class="wd-key">{{ o.key }})</span><span class="wd-text">{{ o.text }}</span>
            <span v-if="answered && o.key === picked" class="wd-mine">{{ CET_WRONG.YOUR_ANSWER }}</span>
          </button>
        </div>
      </section>

      <div v-if="answered" class="wd-feedback" :class="correct ? 'ok' : 'bad'" role="status">
        <span class="wd-feedback-text">{{ correct ? CET_WRONG.RIGHT : CET_WRONG.wrong(answerKey) }}</span>
        <span class="wd-spacer" />
        <MiButton variant="primary" data-action="next-drill" @click="next">{{ pos < items.length - 1 ? CET_WRONG.NEXT : CET_WRONG.FINISH }}</MiButton>
      </div>
      <div v-if="answered && !correct && explanation" class="wd-explain">
        <p class="wd-explain-title">{{ CET_WRONG.EXPLANATION }}</p>
        <p>{{ explanation }}</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.wd { display: flex; flex-direction: column; gap: var(--mi-sp-4); width: 100%; max-width: 760px; margin-inline: auto; }
.wd-top { display: flex; align-items: center; gap: var(--mi-sp-3); }
.wd-spacer { flex: 1 1 0; }
.wd-link { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: transparent; color: var(--mi-text-3); font: var(--mi-fs-label) var(--mi-font-family); cursor: pointer; }
.wd-link:hover { color: var(--mi-text); }
.wd-count { color: var(--mi-text-2); font-size: var(--mi-fs-label); font-variant-numeric: tabular-nums; }
.wd-progress { height: 3px; border-radius: 999px; background: var(--mi-border); overflow: hidden; }
.wd-progress span { display: block; height: 100%; background: var(--mi-blue-deep); transition: width var(--mi-dur-slow) var(--mi-ease-out); }
.wd-card { display: flex; flex-direction: column; gap: var(--mi-sp-3); padding: var(--mi-sp-4) var(--mi-sp-6); border: 1px solid var(--mi-border); border-radius: var(--mi-radius-lg); background: var(--mi-card); }
.wd-meta { margin: 0; color: var(--mi-text-3); font-size: var(--mi-fs-caption); }
.wd-toggle { align-self: flex-start; color: var(--mi-blue-deep); }
.wd-passage { max-height: 280px; overflow-y: auto; margin-top: var(--mi-sp-2); padding: var(--mi-sp-3) var(--mi-sp-4); border-radius: var(--mi-radius); background: var(--mi-blue-light); font-family: var(--mi-font-serif); line-height: 1.7; }
.wd-passage p { margin: 0 0 var(--mi-sp-2); }
.wd-stem { margin: 0; font-family: var(--mi-font-serif); font-size: var(--mi-fs-body); line-height: 1.6; }
.wd-options { display: flex; flex-direction: column; gap: var(--mi-sp-1); }
.wd-options.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
.wd-opt { display: flex; align-items: center; gap: var(--mi-sp-2); min-height: 40px; padding: var(--mi-sp-2) var(--mi-sp-3); border: 1px solid transparent; border-radius: var(--mi-radius); background: transparent; color: var(--mi-text); font: var(--mi-fs-body) var(--mi-font-family); text-align: left; cursor: pointer; transition: background-color var(--mi-dur-fast) var(--mi-ease); }
.wd-opt:hover:not(:disabled) { background: var(--mi-blue-light); }
.wd-opt:disabled { cursor: default; }
.wd-opt.is-right { border-color: var(--mi-success-deep); background: var(--mi-success-fill); }
.wd-opt.is-wrong { border-color: var(--mi-error-deep); background: var(--mi-error-fill); }
.wd-opt.is-dim { opacity: 0.6; }
.wd-key { flex-shrink: 0; color: var(--mi-text-2); font-weight: 500; }
.wd-text { flex: 1 1 auto; min-width: 0; font-family: var(--mi-font-serif); }
.wd-mine { flex-shrink: 0; color: var(--mi-text-3); font-size: var(--mi-fs-caption); }
.wd-feedback { display: flex; align-items: center; gap: var(--mi-sp-3); padding: var(--mi-sp-3) var(--mi-sp-4); border-radius: var(--mi-radius-lg); }
.wd-feedback.ok { background: var(--mi-success-fill); color: var(--mi-success-deep); }
.wd-feedback.bad { background: var(--mi-error-fill); color: var(--mi-error-deep); }
.wd-feedback-text { font-weight: 500; }
.wd-explain { padding: var(--mi-sp-3) var(--mi-sp-4); border: 1px solid var(--mi-border); border-radius: var(--mi-radius-lg); background: var(--mi-card); line-height: 1.7; }
.wd-explain p { margin: 0; }
.wd-explain-title { margin-bottom: var(--mi-sp-1) !important; color: var(--mi-text-3); font-size: var(--mi-fs-caption); }
.wd-done { display: flex; flex-direction: column; align-items: center; gap: var(--mi-sp-3); padding: var(--mi-sp-12) 0; color: var(--mi-success-deep); }
.wd-done-title { margin: 0; color: var(--mi-text); font-size: var(--mi-fs-title); }
@media (max-width: 560px) {
  .wd-card { padding: var(--mi-sp-4); }
  .wd-feedback { position: sticky; bottom: 0; }
}
@media (prefers-reduced-motion: reduce) { .wd-progress span, .wd-opt { transition: none; } }
</style>
