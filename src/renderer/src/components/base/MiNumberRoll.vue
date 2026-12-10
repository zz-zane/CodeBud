<script setup lang="ts">
/**
 * MiNumberRoll：只滚动真正发生变化的数字位（零新依赖）。
 *
 * - 支持传入纯数字或带文案的短串（如「共 42 题」「第 2 / 5 题」），静态字符原样渲染。
 * - 数字按个位右对齐（key = g{i}-p{place}），9 → 10 时新增十位淡入、个位滚动；
 *   12 → 13 时十位不动、仅个位滚动。
 * - 数值变大向上顶入、变小向下落入；prefers-reduced-motion 下仅保留 ≤100ms 透明度变化。
 */
import { computed, ref, watch } from 'vue'
import { diffNumberRoll, tokenizeNumberRoll } from '../../lib/number-roll'

const props = defineProps<{
  value: number | string
}>()

const tokens = computed(() => tokenizeNumberRoll(props.value))

/** 每组数字最近一次变化的方向（决定该组向上顶还是向下落） */
const directions = ref<Record<string, 'up' | 'down'>>({})

watch(
  () => props.value,
  (next, prev) => {
    if (prev === undefined || prev === next) return
    const diffs = diffNumberRoll(prev, next)
    const nextDirs: Record<string, 'up' | 'down'> = { ...directions.value }
    for (const d of diffs) {
      if (d.direction !== 'none') nextDirs[`g${d.groupIndex}`] = d.direction
    }
    directions.value = nextDirs
  }
)

function transitionOf(groupKey: string): string {
  return directions.value[groupKey] === 'down' ? 'mi-nr-down' : 'mi-nr-up'
}
</script>

<template>
  <span class="mi-nr">
    <span class="mi-nr-sr">{{ value }}</span>
    <span class="mi-nr-visual" aria-hidden="true">
      <template v-for="tok in tokens" :key="tok.key">
        <span v-if="tok.kind === 'text'" class="mi-nr-text">{{ tok.text }}</span>
        <TransitionGroup v-else name="mi-nr-slot" tag="span" class="mi-nr-group">
          <span v-for="d in tok.digits" :key="d.key" class="mi-nr-digit">
            <Transition :name="transitionOf(tok.key)">
              <span :key="d.char" class="mi-nr-char">{{ d.char }}</span>
            </Transition>
          </span>
        </TransitionGroup>
      </template>
    </span>
  </span>
</template>

<style scoped>
.mi-nr {
  display: inline;
  font-variant-numeric: tabular-nums;
}

.mi-nr-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
  pointer-events: none;
}

.mi-nr-visual {
  display: inline;
}

.mi-nr-group {
  display: inline-flex;
  align-items: baseline;
  vertical-align: baseline;
}

.mi-nr-digit {
  position: relative;
  display: inline-grid;
  place-items: center;
  overflow: hidden;
  line-height: inherit;
  min-width: 1ch;
}

.mi-nr-char {
  grid-area: 1 / 1;
  display: inline-block;
  will-change: transform, opacity, filter;
}

/* 数值增加：旧字上退 + 微糊淡出，新字从下顶上 + 去糊淡入（160ms） */
.mi-nr-up-enter-active,
.mi-nr-up-leave-active,
.mi-nr-down-enter-active,
.mi-nr-down-leave-active {
  transition:
    transform 160ms var(--mi-ease-out),
    opacity 160ms var(--mi-ease-out),
    filter 160ms var(--mi-ease-out);
}

.mi-nr-up-leave-active,
.mi-nr-down-leave-active {
  position: relative;
  pointer-events: none;
  transition-duration: 130ms;
  transition-timing-function: var(--mi-ease-in);
}

.mi-nr-up-enter-from {
  opacity: 0;
  transform: translateY(7px);
  filter: blur(3px);
}
.mi-nr-up-leave-to {
  opacity: 0;
  transform: translateY(-7px);
  filter: blur(3px);
}

.mi-nr-down-enter-from {
  opacity: 0;
  transform: translateY(-7px);
  filter: blur(3px);
}
.mi-nr-down-leave-to {
  opacity: 0;
  transform: translateY(7px);
  filter: blur(3px);
}

/* 位数增减（如 9 → 10 / 10 → 9）：新增位柔和淡入、消失位淡出 */
.mi-nr-slot-enter-active,
.mi-nr-slot-leave-active {
  transition:
    opacity 160ms var(--mi-ease-out),
    transform 160ms var(--mi-ease-out);
}
.mi-nr-slot-enter-from,
.mi-nr-slot-leave-to {
  opacity: 0;
  transform: translateY(5px);
}
</style>
