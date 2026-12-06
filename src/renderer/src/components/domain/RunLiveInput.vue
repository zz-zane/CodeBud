<script setup lang="ts">
/**
 * 互动运行的终端（docs/43 J1）：程序输出边到边显示，末尾就是输入处，Enter 送进程序。
 * 练习场输出区和课文内嵌运行卡共用（Codex 第三轮：课文里的 Scanner(System.in) 示例原地等输入却没地方敲）。
 */
import { nextTick, onMounted, ref, watch } from 'vue'
import { useRunnerStore } from '../../stores/runner'
import { RUNNER_UI } from '../../lib/copy'

const props = defineProps<{ /** 挂载后自动拿焦点（默认是） */ autofocus?: boolean }>()
const runner = useRunnerStore()
const root = ref<HTMLElement>()
const input = ref<HTMLInputElement>()
const line = ref('')

function send(): void {
  runner.sendInput(line.value + '\n')
  line.value = ''
}
// 组字刚结束的那一下 Enter 也要吃掉：Chrome 会在 compositionend 之后再补一个不算组字的 Enter（同 MiInput.vue）
let imeEnterPending = false
/** 粘贴多行：前面每一整行依次送进程序，最后不带换行的一截留在输入处（docs/44 §2，替代原来的预填输入框） */
function onPaste(e: ClipboardEvent): void {
  const text = e.clipboardData?.getData('text') ?? ''
  if (!/\r?\n/.test(text)) return
  e.preventDefault()
  const parts = (line.value + text).split(/\r?\n/)
  line.value = parts.pop() ?? ''
  for (const p of parts) runner.sendInput(p + '\n')
}
function onCompositionEnd(): void { imeEnterPending = true }
function onKeyup(): void { imeEnterPending = false }
function onKey(e: KeyboardEvent): void {
  // 中文输入法选字时按的 Enter 是确认候选词，不是送出（keyCode 229 = 输入法正在处理这个键）
  if (e.key === 'Enter') {
    if (e.isComposing || e.keyCode === 229) return
    if (imeEnterPending) {
      imeEnterPending = false
      return
    }
    e.preventDefault()
    send()
    return
  }
  // Ctrl+Z（Windows 控制台习惯）/ Ctrl+D：结束输入
  if (e.ctrlKey && (e.key === 'z' || e.key === 'd')) {
    e.preventDefault()
    if (line.value) send()
    runner.sendInput('\u0004')
  }
}

onMounted(() => { if (props.autofocus !== false) void nextTick(() => input.value?.focus({ preventScroll: true })) })
// 自己是滚动容器时（课文卡里限了高度）跟着滚到底；练习场由外层输出区负责滚
watch(() => runner.liveOutput, () => {
  void nextTick(() => { const el = root.value; if (el && el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight })
})

defineExpose({ focus: () => input.value?.focus() })
</script>

<template>
  <div ref="root" class="live" data-testid="live-terminal" @click="input?.focus()">
    <pre class="live-text">{{ runner.liveOutput }}<input
      ref="input"
      v-model="line"
      class="live-input"
      :aria-label="RUNNER_UI.LIVE_INPUT"
      spellcheck="false"
      autocomplete="off"
      @keydown="onKey"
      @paste="onPaste"
      @compositionend="onCompositionEnd"
      @keyup="onKeyup"
    /></pre>
    <p class="live-hint">{{ RUNNER_UI.LIVE_HINT }}</p>
  </div>
</template>

<style scoped>
.live { display: flex; flex-direction: column; gap: var(--mi-sp-2); min-height: 100%; cursor: text; }
.live-text { margin: 0; white-space: pre-wrap; word-break: break-word; color: var(--mi-text); }
.live-input { min-width: 4ch; field-sizing: content; padding: 0; border: 0; outline: none; background: var(--mi-blue-light); color: var(--mi-text); font: inherit; caret-color: var(--mi-blue-deep); }
.live-hint { margin: 0; color: var(--mi-text-3); font: var(--mi-fs-caption) var(--mi-font-family); }
</style>
