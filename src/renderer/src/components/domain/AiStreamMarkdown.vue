<script setup lang="ts">
/**
 * 流式 Markdown 渲染器（H 项）：
 * - 前 N-1 个已闭合块通过 v-memo 缓存，永不重排、不重播；
 * - 仅最后一个活跃块在内容增长时，把新到达的尾部词/短语包裹为 `.mi-stream-word`
 *   播一次 blur(6px)→0 + opacity 0→1 渐显（240ms），已显示字符纹丝不动。
 */
import { computed, ref, watch } from 'vue'
import { prefersReducedMotion } from '../../lib/number-roll'
import { splitMarkdownBlocks, wrapTrailingStreamText } from '../../lib/stream-fade'

const props = defineProps<{
  content: string
  renderHtml: (raw: string) => string
}>()

const blocks = computed(() => splitMarkdownBlocks(props.content))
const settledBlocks = computed(() => blocks.value.slice(0, -1))
const activeBlock = computed(() => blocks.value.at(-1) ?? '')
const activeIndex = computed(() => Math.max(0, blocks.value.length - 1))

const activeEl = ref<HTMLElement | null>(null)
let lastIdx = -1
let settledLen = 0

function paintActive(): void {
  const el = activeEl.value
  if (!el) return
  const raw = activeBlock.value
  if (!raw) {
    el.innerHTML = ''
    settledLen = 0
    lastIdx = -1
    return
  }
  if (activeIndex.value !== lastIdx) {
    lastIdx = activeIndex.value
    settledLen = 0
  }
  el.innerHTML = props.renderHtml(raw)
  if (!prefersReducedMotion()) {
    settledLen = wrapTrailingStreamText(el, settledLen)
  } else {
    settledLen = el.textContent?.length ?? 0
  }
}

watch([activeBlock, activeIndex, activeEl], paintActive, { immediate: true, flush: 'post' })
</script>

<template>
  <div class="markdown-body rich-markdown ai-stream-md">
    <div
      v-for="(blk, bi) in settledBlocks"
      :key="bi"
      v-memo="[blk]"
      v-html="renderHtml(blk)"
    />
    <div ref="activeEl" class="ai-stream-active" />
  </div>
</template>
