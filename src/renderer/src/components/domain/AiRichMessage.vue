<script setup lang="ts">
import { computed, ref, onBeforeUnmount, onMounted } from 'vue'
import { parseAiRichBlocks, type AiRichSegment } from '../../lib/ai-rich-blocks'
import { renderMarkdown } from '../../lib/md'
import { AI_ASSISTANT } from '../../lib/copy'
import InteractiveHtmlSandbox from '../study/InteractiveHtmlSandbox.vue'
import VideoCard from './video/VideoCard.vue'
import AiFlowBlock from './ai-blocks/AiFlowBlock.vue'
import AiPointsBlock from './ai-blocks/AiPointsBlock.vue'
import AiWidgetBlock from './ai-blocks/AiWidgetBlock.vue'
import AiStreamMarkdown from './AiStreamMarkdown.vue'
import { useContentStore } from '../../stores/content'
import { useVideoStore } from '../../stores/video'
import { VIDEO_GENERATION_TEXT as VT } from '../../../../shared/video-copy'
const content = useContentStore()
const video = useVideoStore()
onMounted(() => { if (!video.videos.length && !window.miai.isRemote) void video.refresh() })
function videoOf(id: string) {
  return video.videos.find(item => item.id === id)
    ?? content.bundle.animations?.find(item => item.id === id)
}
function regenerate(id: string): void {
  const item = videoOf(id)
  if (item) video.open({ question: item.question, lessonId: item.lessonId, avoid: item.acts.map(act => act.skin) })
}

const props = defineProps<{
  content: string
  /** 正在流式生成：仅对新到达的尾部词做淡入去糊（已显示文字不重播） */
  streaming?: boolean
}>()

const emit = defineEmits<{
  (e: 'action', payload: { type: 'feynman' | 'visualize' | 'prompt' | 'select-option'; text?: string; concept?: string; topic?: string; option?: string }): void
  (e: 'select-option', option: string): void
}>()

const segments = computed<AiRichSegment[]>(() => {
  return parseAiRichBlocks(props.content || '')
})


function safeScore(score: unknown): number {
  const n = Number(score)
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0
}

function renderHtml(raw?: string): string {
  const safe = typeof raw === 'string' ? raw : ''
  if (!safe) return ''
  try {
    // 第 4 个参数：代码块带「放入代码框」按钮（docs/43 J3；手机端 md.ts 自己会去掉）
    return renderMarkdown(safe, false, false, true).html
  } catch {
    return safe.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  }
}

function diagnosisBadge(type: string): string {
  switch (type) {
    case 'structural':
      return AI_ASSISTANT.DIAGNOSIS_STRUCTURAL
    case 'deviation':
      return AI_ASSISTANT.DIAGNOSIS_DEVIATION
    case 'application':
      return AI_ASSISTANT.DIAGNOSIS_APPLICATION
    case 'metacognitive':
      return AI_ASSISTANT.DIAGNOSIS_METACOGNITIVE
    default:
      return AI_ASSISTANT.DIAGNOSIS_BADGE
  }
}

// ── Algo Viz Stepper 状态管理 ──
const activeSteps = ref<Record<number, number>>({})
const playingTimers = ref<Record<number, ReturnType<typeof setInterval>>>({})
const isPlaying = ref<Record<number, boolean>>({})

function currentStepOf(idx: number): number {
  return activeSteps.value[idx] ?? 0
}

function setStep(idx: number, step: number, max: number): void {
  activeSteps.value[idx] = Math.max(0, Math.min(max - 1, step))
}

function togglePlay(idx: number, max: number): void {
  if (isPlaying.value[idx]) {
    clearInterval(playingTimers.value[idx])
    delete playingTimers.value[idx]
    isPlaying.value[idx] = false
  } else {
    isPlaying.value[idx] = true
    playingTimers.value[idx] = setInterval(() => {
      const cur = currentStepOf(idx)
      if (cur >= max - 1) {
        setStep(idx, 0, max)
      } else {
        setStep(idx, cur + 1, max)
      }
    }, 1200)
  }
}

// ── Diagram 缩放与源码切换 ──
const diagramZoom = ref<Record<number, number>>({})
const diagramViewSource = ref<Record<number, boolean>>({})

function zoomOf(idx: number): number {
  return diagramZoom.value[idx] ?? 1.0
}

function adjustZoom(idx: number, delta: number): void {
  const cur = zoomOf(idx)
  diagramZoom.value[idx] = Math.max(0.5, Math.min(2.0, parseFloat((cur + delta).toFixed(1))))
}

function resetZoom(idx: number): void {
  diagramZoom.value[idx] = 1.0
}

function toggleSource(idx: number): void {
  diagramViewSource.value[idx] = !diagramViewSource.value[idx]
}


// ── Progressive Solve-Steps 状态管理 ──
const unlockedSteps = ref<Record<number, number>>({})

function unlockedCountOf(idx: number): number {
  return unlockedSteps.value[idx] ?? 1 // 默认解锁第 1 步
}

function unlockNext(idx: number, total: number): void {
  const cur = unlockedCountOf(idx)
  if (cur < total) unlockedSteps.value[idx] = cur + 1
}

function unlockAll(idx: number, total: number): void {
  unlockedSteps.value[idx] = total
}

function unlockTo(idx: number, stepIndex: number): void {
  const cur = unlockedCountOf(idx)
  if (stepIndex + 1 > cur) unlockedSteps.value[idx] = stepIndex + 1
}

function chooseAskOption(label: string): void {
  emit('select-option', label)
}

onBeforeUnmount(() => {
  Object.values(playingTimers.value).forEach((t) => clearInterval(t))
})
</script>

<template>
  <div class="ai-rich-message-container">
    <template v-for="(seg, idx) in segments" :key="idx">
      <!-- 1. 普通 Markdown 段落 -->
      <AiStreamMarkdown
        v-if="seg.type === 'markdown' && props.streaming && idx === segments.length - 1"
        :content="seg.content"
        :render-html="renderHtml"
      />
      <div v-else-if="seg.type === 'markdown'" class="markdown-body rich-markdown" v-html="renderHtml(seg.content)" />
      <div v-else-if="seg.type === 'anim-card'" class="anim-card-wrap">
        <VideoCard
          v-if="videoOf(seg.videoId)"
          :video="videoOf(seg.videoId)!"
          :show-regenerate="true"
          @play="video.play($event)"
          @regenerate="regenerate($event.id)"
        />
        <div v-else class="rich-card anim-card"><span>{{ VT.unavailable }}</span></div>
      </div>
      <AiFlowBlock v-else-if="seg.type === 'flow'" :data="seg.data" />
      <AiPointsBlock v-else-if="seg.type === 'points'" :data="seg.data" />
      <AiWidgetBlock v-else-if="seg.type === 'widget'" :html="seg.html" />
      <p v-else-if="seg.type === 'widget-pending'" class="widget-pending">{{ AI_ASSISTANT.WIDGET_PENDING }}</p>
      <InteractiveHtmlSandbox v-else-if="seg.type === 'artifact'" :html="seg.html" :title="seg.title" />

      
      <!-- 5. 交互式追问澄清卡 (ask-user) -->
      <div v-else-if="seg.type === 'ask-user'" class="rich-card ask-user-card">
        <div class="card-header ask-user-header">
          <div class="badge-row">
            <span class="category-badge ask-user-badge">
              {{ AI_ASSISTANT.ASK_USER_BADGE }}
            </span>
            <span class="card-title">{{ seg.data.question }}</span>
          </div>
        </div>

        <div class="card-body">
          <div v-if="seg.data.reason" class="ask-reason-row">
            <span class="row-text ask-reason">{{ seg.data.reason }}</span>
          </div>

          <div class="ask-options-title">
            {{ AI_ASSISTANT.ASK_USER_OPTIONS_TITLE }}
          </div>

          <div class="ask-options-list">
            <button
              v-for="(opt, optIdx) in seg.data.options"
              :key="optIdx"
              type="button"
              class="ask-option-btn"
              @click="chooseAskOption(opt.label)"
            >
              <span class="opt-label">{{ opt.label }}</span>
              <span v-if="opt.description" class="opt-desc">{{ opt.description }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- 6. 渐进式分步解题引导卡 (solve-steps) -->
      <div v-else-if="seg.type === 'solve-steps'" class="rich-card solve-steps-card">
        <div class="card-header solve-steps-header">
          <div>
            <span class="card-title">{{ seg.data.title }}</span>
            <span v-if="seg.data.strategy" class="card-subtitle"> · {{ seg.data.strategy }}</span>
          </div>
          <div class="solve-header-right">
            <span class="solve-progress-pill">
              {{ AI_ASSISTANT.solveStepsProgress(unlockedCountOf(idx), seg.data.steps.length) }}
            </span>
            <button
              v-if="unlockedCountOf(idx) < seg.data.steps.length"
              type="button"
              class="solve-top-btn"
              @click="unlockNext(idx, seg.data.steps.length)"
            >
              {{ AI_ASSISTANT.SOLVE_STEPS_UNLOCK_NEXT }}
            </button>
            <button
              v-if="unlockedCountOf(idx) < seg.data.steps.length"
              type="button"
              class="solve-top-btn ghost"
              @click="unlockAll(idx, seg.data.steps.length)"
            >
              {{ AI_ASSISTANT.SOLVE_STEPS_UNLOCK_ALL }}
            </button>
          </div>
        </div>

        <div class="card-body solve-body">
          <div
            v-for="(step, sIdx) in seg.data.steps"
            :key="sIdx"
            class="step-panel"
            :class="{ locked: sIdx >= unlockedCountOf(idx), unlocked: sIdx < unlockedCountOf(idx) }"
          >
            <div class="step-head">
              <span class="step-num-badge">{{ sIdx + 1 }}</span>
              <span class="step-head-title">{{ step.title }}</span>
              <button
                v-if="sIdx >= unlockedCountOf(idx)"
                type="button"
                class="step-reveal-btn"
                @click="unlockTo(idx, sIdx)"
              >
                {{ AI_ASSISTANT.SOLVE_STEPS_REVEAL_STEP }}
              </button>
            </div>

            <div class="step-hint-box">
              <span class="hint-bullet">💡</span>
              <span class="hint-text">{{ step.hint }}</span>
            </div>

            <!-- 仅在解锁后揭晓具体推导与代码 -->
            <div v-if="sIdx < unlockedCountOf(idx)" class="step-unlocked-content">
              <div class="step-detail-text" v-html="renderHtml(step.detail)" />
              <pre v-if="step.code" class="step-code-block"><code>{{ step.code }}</code></pre>
            </div>
          </div>
        </div>
      </div>

      <!-- 2. DeepTutor 错因诊断卡 -->
      <div v-else-if="seg.type === 'diagnosis'" class="rich-card diagnosis-card">
        <div class="card-header">
          <div class="badge-row">
            <span class="category-badge" :class="'type-' + seg.data.errorType">
              {{ diagnosisBadge(seg.data.errorType) }}
            </span>
            <span class="card-title">{{ seg.data.title }}</span>
          </div>
          <span class="sub-badge">{{ AI_ASSISTANT.DIAGNOSIS_BADGE }}</span>
        </div>

        <div class="card-body">
          <div v-if="seg.data.location" class="info-row">
            <span class="row-label">{{ AI_ASSISTANT.DIAGNOSIS_LOCATION_LABEL }}</span>
            <code class="code-loc">{{ seg.data.location }}</code>
          </div>

          <div class="info-row">
            <span class="row-label">{{ AI_ASSISTANT.DIAGNOSIS_CAUSE_LABEL }}</span>
            <p class="row-text cause-text">{{ seg.data.rootCause }}</p>
          </div>

          <div class="info-row">
            <span class="row-label">{{ AI_ASSISTANT.DIAGNOSIS_REMEDY_LABEL }}</span>
            <p class="row-text remedy-text">{{ seg.data.remediation }}</p>
          </div>

          <div v-if="seg.data.checkQuestion" class="check-box">
            <div class="check-header">
              <span class="check-icon">💡</span>
              <span class="check-label">{{ AI_ASSISTANT.DIAGNOSIS_QUESTION_LABEL }}</span>
            </div>
            <p class="check-question">{{ seg.data.checkQuestion }}</p>
          </div>
        </div>

        <div class="card-actions">
          <button
            type="button"
            class="action-btn feynman-btn"
            @click="emit('action', { type: 'feynman', concept: seg.data.title })"
          >
            {{ AI_ASSISTANT.ACTION_ENTER_FEYNMAN }}
          </button>
          <button
            type="button"
            class="action-btn viz-btn"
            @click="emit('action', { type: 'visualize', topic: seg.data.title })"
          >
            {{ AI_ASSISTANT.ACTION_GEN_VIZ }}
          </button>
        </div>
      </div>

      <!-- 3. DeepTutor 费曼复述检验卡 -->
      <div v-else-if="seg.type === 'feynman'" class="rich-card feynman-card">
        <div class="card-header">
          <div class="badge-row">
            <span class="feynman-status-badge" :class="{ passed: seg.data.passed, retry: !seg.data.passed }">
              {{ seg.data.passed ? AI_ASSISTANT.FEYNMAN_PASSED : AI_ASSISTANT.FEYNMAN_RETRY }}
            </span>
            <span class="card-title">{{ seg.data.concept }}</span>
          </div>
          <span class="sub-badge">{{ AI_ASSISTANT.FEYNMAN_BADGE }}</span>
        </div>

        <div class="card-body">
          <div class="score-section">
            <div class="score-header">
              <span class="score-label">{{ AI_ASSISTANT.FEYNMAN_MASTERY_SCORE }}</span>
              <span class="score-val">{{ safeScore(seg.data.score) }}%</span>
            </div>
            <div class="progress-bar-bg">
              <div
                class="progress-bar-fill"
                :style="{ width: safeScore(seg.data.score) + '%' }"
                :class="{ passed: seg.data.passed }"
              />
            </div>
          </div>

          <div class="info-row">
            <span class="row-label">{{ AI_ASSISTANT.FEYNMAN_FEEDBACK_LABEL }}</span>
            <p class="row-text">{{ seg.data.feedback }}</p>
          </div>

          <div v-if="seg.data.gap" class="info-row">
            <span class="row-label">{{ AI_ASSISTANT.FEYNMAN_GAP_LABEL }}</span>
            <p class="row-text gap-text">{{ seg.data.gap }}</p>
          </div>
        </div>

        <div v-if="seg.data.followUpPrompt" class="card-actions">
          <button
            type="button"
            class="action-btn prompt-btn"
            @click="emit('action', { type: 'prompt', text: seg.data.followUpPrompt })"
          >
            {{ AI_ASSISTANT.ACTION_ANSWER_PROMPT }}
          </button>
        </div>
      </div>

      <!-- 4. 交互式算法演化沙盒 (algo-viz) -->
      <div v-else-if="seg.type === 'algo-viz'" class="rich-card algo-viz-card">
        <div class="card-header">
          <div>
            <span class="card-title">{{ seg.data.title }}</span>
            <span v-if="seg.data.subtitle" class="card-subtitle"> · {{ seg.data.subtitle }}</span>
          </div>
          <span class="sub-badge">{{ AI_ASSISTANT.ALGO_VIZ_BADGE }}</span>
        </div>

        <div v-if="seg.data.steps && seg.data.steps.length" class="card-body">
          <div class="step-indicator-row">
            <span class="step-label-tag">{{ seg.data.steps[currentStepOf(idx)]?.label }}</span>
            <span class="step-counter">{{ AI_ASSISTANT.stepCounter(currentStepOf(idx) + 1, seg.data.steps.length) }}</span>
          </div>

          <!-- 元素数组可视化 -->
          <div v-if="seg.data.steps[currentStepOf(idx)]?.items?.length" class="items-canvas">
            <div
              v-for="(item, itemIdx) in seg.data.steps[currentStepOf(idx)].items"
              :key="itemIdx"
              class="item-node"
              :class="{
                highlighted: seg.data.steps[currentStepOf(idx)].highlights?.includes(itemIdx)
              }"
            >
              <!-- 顶部指针徽章 -->
              <div class="pointer-slot">
                <span
                  v-if="seg.data.steps[currentStepOf(idx)].pointers?.[String(itemIdx)]"
                  class="pointer-chip"
                >
                  {{ seg.data.steps[currentStepOf(idx)].pointers?.[String(itemIdx)] }}
                </span>
              </div>
              <div class="item-box">
                {{ item }}
              </div>
              <div class="item-index">{{ itemIdx }}</div>
            </div>
          </div>

          <!-- 步骤讲解与备注 -->
          <div v-if="seg.data.steps[currentStepOf(idx)]?.explanation" class="step-explanation">
            {{ seg.data.steps[currentStepOf(idx)].explanation }}
          </div>
          <div v-if="seg.data.steps[currentStepOf(idx)]?.note" class="step-note">
            {{ seg.data.steps[currentStepOf(idx)].note }}
          </div>
        </div>

        <!-- 步进交互控制栏 -->
        <div class="stepper-controls">
          <button
            type="button"
            class="step-ctrl-btn"
            :disabled="currentStepOf(idx) <= 0"
            @click="setStep(idx, 0, seg.data.steps.length)"
          >
            {{ AI_ASSISTANT.STEP_RESET }}
          </button>
          <button
            type="button"
            class="step-ctrl-btn"
            :disabled="currentStepOf(idx) <= 0"
            @click="setStep(idx, currentStepOf(idx) - 1, seg.data.steps.length)"
          >
            {{ AI_ASSISTANT.STEP_PREV }}
          </button>
          <button
            type="button"
            class="step-ctrl-btn play-btn"
            @click="togglePlay(idx, seg.data.steps.length)"
          >
            {{ isPlaying[idx] ? AI_ASSISTANT.STEP_PAUSE : AI_ASSISTANT.STEP_AUTOPLAY }}
          </button>
          <button
            type="button"
            class="step-ctrl-btn"
            :disabled="currentStepOf(idx) >= seg.data.steps.length - 1"
            @click="setStep(idx, currentStepOf(idx) + 1, seg.data.steps.length)"
          >
            {{ AI_ASSISTANT.STEP_NEXT }}
          </button>
        </div>
      </div>

      <!-- 5. 流程图与 SVG 矢量图解 (mermaid / svg) -->
      <div v-else-if="seg.type === 'mermaid' || seg.type === 'svg'" class="rich-card diagram-card">
        <div class="card-header">
          <span class="card-title">{{ AI_ASSISTANT.DIAGRAM_BADGE }}</span>
          <div class="diagram-tools">
            <button
              type="button"
              class="tool-btn"
              @click="adjustZoom(idx, -0.2)"
            >
              {{ AI_ASSISTANT.ZOOM_OUT }}
            </button>
            <button
              type="button"
              class="tool-btn"
              @click="resetZoom(idx)"
            >
              {{ AI_ASSISTANT.ZOOM_RESET }}
            </button>
            <button
              type="button"
              class="tool-btn"
              @click="adjustZoom(idx, 0.2)"
            >
              {{ AI_ASSISTANT.ZOOM_IN }}
            </button>
            <button
              type="button"
              class="tool-btn source-btn"
              @click="toggleSource(idx)"
            >
              {{ diagramViewSource[idx] ? AI_ASSISTANT.PREVIEW_CHART : AI_ASSISTANT.VIEW_SOURCE }}
            </button>
          </div>
        </div>

        <div class="diagram-viewport">
          <pre v-if="diagramViewSource[idx]" class="diagram-code"><code>{{ seg.raw }}</code></pre>
          <div
            v-else
            class="svg-renderer"
            :style="{ transform: 'scale(' + zoomOf(idx) + ')', transformOrigin: 'top center' }"
            v-html="seg.svg"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.widget-pending { margin: var(--mi-sp-3) 0; padding: var(--mi-sp-6) var(--mi-sp-4); border: 1px dashed var(--mi-border-control); border-radius: 12px; color: var(--mi-text-3); font-size: var(--mi-fs-label); text-align: center; }
.anim-card { display:flex; flex-direction:column; gap:8px; padding:12px; }
.anim-card button { margin-right:8px; cursor:pointer; }
.ai-rich-message-container {
  display: flex;
  flex-direction: column;
  gap: var(--mi-sp-3);
  width: 100%;
}

.rich-card {
  border-radius: var(--radius-lg, 12px);
  background: var(--cds-surface-1);
  border: 1px solid var(--mi-border);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
  overflow: hidden;
  transition: border-color var(--mi-dur-fast, 0.2s) ease;
}

.rich-card:hover {
  border-color: var(--mi-blue-deep);
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--mi-sp-3) var(--mi-sp-4);
  border-bottom: 1px solid var(--mi-border);
  background: color-mix(in srgb, var(--mi-bg) 50%, transparent);
}

.badge-row {
  display: flex;
  align-items: center;
  gap: var(--mi-sp-2);
}

.category-badge {
  padding: 2px var(--mi-sp-2);
  border-radius: 4px;
  font-size: var(--mi-fs-caption);
  font-weight: 500;
}

.type-structural {
  background: var(--mi-error-fill);
  color: var(--mi-error-deep);
  border: 1px solid color-mix(in srgb, var(--mi-error-deep) 30%, var(--mi-bg));
}
.type-deviation {
  background: var(--mi-warn-fill);
  color: var(--mi-warn-deep);
  border: 1px solid color-mix(in srgb, var(--mi-warn-edge) 45%, var(--mi-bg));
}
.type-application {
  background: color-mix(in srgb, var(--mi-cat-blue) 9%, var(--mi-bg));
  color: var(--mi-cat-blue);
  border: 1px solid color-mix(in srgb, var(--mi-cat-blue) 30%, var(--mi-bg));
}
.type-metacognitive {
  background: color-mix(in srgb, var(--mi-purple-ink) 8%, var(--mi-bg));
  color: var(--mi-purple-ink);
  border: 1px solid color-mix(in srgb, var(--mi-purple-ink) 25%, var(--mi-bg));
}

.card-title {
  font-weight: 500;
  font-size: var(--mi-fs-label);
  color: var(--mi-text);
}

.card-subtitle {
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-2);
}

.sub-badge {
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-3);
}

.card-body {
  padding: var(--mi-sp-3) var(--mi-sp-4);
  display: flex;
  flex-direction: column;
  gap: var(--mi-sp-3);
}

.info-row {
  display: flex;
  flex-direction: column;
  gap: var(--mi-sp-1);
}

.row-label {
  font-size: var(--mi-fs-caption);
  font-weight: 500;
  color: var(--mi-text-2);
}

.row-text {
  font-size: var(--mi-fs-label);
  line-height: 1.6;
  color: var(--mi-text);
  margin: 0;
}

.cause-text {
  color: var(--mi-error-deep);
}

.remedy-text {
  color: var(--mi-success-deep);
}

.code-loc {
  font-family: var(--mi-code, monospace);
  font-size: var(--mi-fs-caption);
  background: var(--mi-bg);
  padding: 2px var(--mi-sp-2);
  border-radius: 4px;
  border: 1px solid var(--mi-border);
  color: var(--mi-error-deep);
  align-self: flex-start;
}

.check-box {
  background: color-mix(in srgb, var(--mi-cat-blue) 9%, var(--mi-bg));
  border: 1px solid color-mix(in srgb, var(--mi-cat-blue) 30%, var(--mi-bg));
  border-radius: 8px;
  padding: var(--mi-sp-2) var(--mi-sp-3);
}

.check-header {
  display: flex;
  align-items: center;
  gap: var(--mi-sp-2);
  font-size: var(--mi-fs-caption);
  font-weight: 500;
  color: var(--mi-cat-blue);
  margin-bottom: var(--mi-sp-1);
}

.check-question {
  font-size: var(--mi-fs-label);
  color: var(--mi-text);
  margin: 0;
  line-height: 1.5;
}

.card-actions {
  display: flex;
  gap: var(--mi-sp-3);
  padding: var(--mi-sp-3) var(--mi-sp-4);
  background: color-mix(in srgb, var(--mi-bg) 40%, transparent);
  border-top: 1px solid var(--mi-border);
}

.action-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--mi-sp-2);
  padding: var(--mi-sp-1) var(--mi-sp-3);
  border-radius: 6px;
  font-size: var(--mi-fs-caption);
  font-weight: 500;
  cursor: pointer;
  border: 1px solid transparent;
  transition: background-color var(--mi-dur-fast) var(--mi-ease-out), border-color var(--mi-dur-fast) var(--mi-ease-out), color var(--mi-dur-fast) var(--mi-ease-out);
}

.feynman-btn {
  background: var(--mi-success-fill);
  color: var(--mi-success-deep);
  border-color: color-mix(in srgb, var(--mi-success-deep) 30%, var(--mi-bg));
}
.feynman-btn:hover {
  background: color-mix(in srgb, var(--mi-success-deep) 16%, var(--mi-bg));
}

.viz-btn {
  background: color-mix(in srgb, var(--mi-cat-blue) 9%, var(--mi-bg));
  color: var(--mi-cat-blue);
  border-color: color-mix(in srgb, var(--mi-cat-blue) 30%, var(--mi-bg));
}
.viz-btn:hover {
  background: color-mix(in srgb, var(--mi-cat-blue) 18%, var(--mi-bg));
}

.prompt-btn {
  background: var(--mi-btn-primary-bg);
  color: var(--mi-btn-primary-text);
}
.prompt-btn:hover {
  filter: brightness(0.92);
}

/* 费曼卡 */
.feynman-status-badge {
  padding: 2px var(--mi-sp-2);
  border-radius: 4px;
  font-size: var(--mi-fs-caption);
  font-weight: 500;
}
.feynman-status-badge.passed {
  background: var(--mi-success-fill);
  color: var(--mi-success-deep);
  border: 1px solid color-mix(in srgb, var(--mi-success-deep) 30%, var(--mi-bg));
}
.feynman-status-badge.retry {
  background: var(--mi-warn-fill);
  color: var(--mi-warn-deep);
  border: 1px solid color-mix(in srgb, var(--mi-warn-edge) 45%, var(--mi-bg));
}

.score-section {
  display: flex;
  flex-direction: column;
  gap: var(--mi-sp-1);
}

.score-header {
  display: flex;
  justify-content: space-between;
  font-size: var(--mi-fs-caption);
  font-weight: 500;
}

.progress-bar-bg {
  width: 100%;
  height: 8px;
  border-radius: 4px;
  background: var(--mi-border);
  overflow: hidden;
}

.progress-bar-fill {
  height: 100%;
  border-radius: 4px;
  background: var(--mi-warn-edge);
  transition: width 0.4s ease;
}
.progress-bar-fill.passed {
  background: var(--mi-success-deep);
}

.gap-text {
  color: var(--mi-warn-deep);
}

/* 算法沙盒 */
.step-indicator-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.step-label-tag {
  font-size: var(--mi-fs-caption);
  font-weight: 500;
  color: var(--mi-cat-blue);
  background: color-mix(in srgb, var(--mi-cat-blue) 9%, var(--mi-bg));
  padding: 2px var(--mi-sp-2);
  border-radius: 4px;
}

.step-counter {
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-2);
}

.items-canvas {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: var(--mi-sp-2);
  padding: var(--mi-sp-4) var(--mi-sp-2) var(--mi-sp-3);
  background: var(--mi-card);
  border: 1px solid var(--mi-border);
  border-radius: 8px;
  overflow-x: auto;
}

.item-node {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 44px;
}

.pointer-slot {
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.pointer-chip {
  font-size: var(--mi-fs-caption);
  font-weight: 500;
  padding: 1px var(--mi-sp-1);
  border-radius: 3px;
  background: var(--mi-cat-blue);
  color: var(--mi-bg);
}

.item-box {
  width: 42px;
  height: 42px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2px solid var(--mi-border);
  border-radius: 8px;
  font-family: var(--mi-code, monospace);
  font-weight: 500;
  font-size: var(--mi-fs-body);
  color: var(--mi-text);
  background: var(--mi-zebra);
  transition: background-color var(--mi-dur-fast) var(--mi-ease-out), border-color var(--mi-dur-fast) var(--mi-ease-out), color var(--mi-dur-fast) var(--mi-ease-out), transform var(--mi-dur-fast) var(--mi-ease-out), box-shadow var(--mi-dur-fast) var(--mi-ease-out);
}

.item-node.highlighted .item-box {
  border-color: var(--mi-cat-blue);
  background: color-mix(in srgb, var(--mi-cat-blue) 9%, var(--mi-bg));
  color: var(--mi-cat-blue);
  transform: translateY(-2px);
  box-shadow: 0 4px 10px rgba(37, 99, 235, 0.18);
}

.item-index {
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-3);
  margin-top: var(--mi-sp-1);
}

.step-explanation {
  font-size: var(--mi-fs-label);
  line-height: 1.6;
  color: var(--mi-text);
  background: color-mix(in srgb, var(--mi-bg) 70%, transparent);
  padding: var(--mi-sp-2) var(--mi-sp-3);
  border-radius: 6px;
  border: 1px solid var(--mi-border);
}

.step-note {
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-2);
  font-style: italic;
}

.stepper-controls {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--mi-sp-2);
  padding: var(--mi-sp-3);
  background: color-mix(in srgb, var(--mi-bg) 50%, transparent);
  border-top: 1px solid var(--mi-border);
}

.step-ctrl-btn {
  padding: var(--mi-sp-1) var(--mi-sp-3);
  border-radius: 6px;
  border: 1px solid var(--mi-border);
  background: var(--mi-card);
  font-size: var(--mi-fs-caption);
  color: var(--mi-text);
  cursor: pointer;
  transition: background-color var(--mi-dur-fast) var(--mi-ease-out), border-color var(--mi-dur-fast) var(--mi-ease-out), color var(--mi-dur-fast) var(--mi-ease-out);
}
.step-ctrl-btn:hover:not(:disabled) {
  background: var(--mi-blue-light);
  border-color: var(--mi-blue-deep);
}
.step-ctrl-btn:disabled {
  color: var(--mi-text-3);
  border-color: var(--mi-border);
  background: var(--mi-bg);
  cursor: not-allowed;
}

.step-ctrl-btn.play-btn {
  background: var(--mi-btn-primary-bg);
  color: var(--mi-btn-primary-text);
  border-color: var(--mi-btn-primary-bg);
}
.step-ctrl-btn.play-btn:hover {
  filter: brightness(0.92);
}

/* 图解卡 */
.diagram-tools {
  display: flex;
  align-items: center;
  gap: var(--mi-sp-2);
}

.tool-btn {
  padding: 2px var(--mi-sp-2);
  border-radius: 4px;
  border: 1px solid var(--mi-border);
  background: var(--mi-card);
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-2);
  cursor: pointer;
}
.tool-btn:hover {
  background: var(--mi-bg);
}

.diagram-viewport {
  padding: var(--mi-sp-4);
  display: flex;
  justify-content: center;
  overflow: auto;
  background: var(--mi-card);
}

.svg-renderer {
  transition: transform 0.2s ease;
  width: 100%;
  display: flex;
  justify-content: center;
}

.diagram-code {
  margin: 0;
  padding: var(--mi-sp-3);
  background: #0f172a;
  color: #f8fafc;
  border-radius: 6px;
  font-family: var(--mi-code, monospace);
  font-size: var(--mi-fs-caption);
  width: 100%;
  overflow-x: auto;
}

/* 追问澄清卡 */
.ask-user-card {
  border-color: var(--mi-border);
}
.ask-user-badge {
  background: var(--mi-success-fill);
  color: var(--mi-success-deep);
  border: 1px solid color-mix(in srgb, var(--mi-success-deep) 30%, var(--mi-bg));
}
.ask-reason-row {
  margin-bottom: var(--mi-sp-2);
}
.ask-reason {
  color: var(--mi-text-2);
  font-size: var(--mi-fs-label);
  line-height: 1.5;
}
.ask-options-title {
  font-size: var(--mi-fs-caption);
  font-weight: 500;
  color: var(--mi-text);
  margin-bottom: var(--mi-sp-2);
}
.ask-options-list {
  display: flex;
  flex-direction: column;
  gap: var(--mi-sp-2);
}
.ask-option-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: var(--mi-sp-2) var(--mi-sp-3);
  border-radius: 8px;
  border: 1px solid var(--mi-border);
  background: var(--mi-card);
  cursor: pointer;
  text-align: left;
  transition: background-color var(--mi-dur-fast) var(--mi-ease-out), border-color var(--mi-dur-fast) var(--mi-ease-out), color var(--mi-dur-fast) var(--mi-ease-out);
}
.ask-option-btn:hover {
  border-color: var(--mi-blue-deep);
  background: var(--mi-blue-light);
}
.opt-label {
  font-size: var(--mi-fs-label);
  font-weight: 500;
  color: var(--mi-text);
}
.opt-desc {
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-2);
}

/* 分步解题卡 */
.solve-steps-card {
  border-color: var(--mi-border);
}
.solve-header-right {
  display: flex;
  align-items: center;
  gap: var(--mi-sp-2);
}
.solve-progress-pill {
  font-size: var(--mi-fs-caption);
  font-weight: 500;
  color: var(--mi-cat-blue);
  background: color-mix(in srgb, var(--mi-cat-blue) 9%, var(--mi-bg));
  padding: 2px var(--mi-sp-2);
  border-radius: 12px;
}
.solve-top-btn {
  padding: 3px var(--mi-sp-2);
  border-radius: 6px;
  font-size: var(--mi-fs-caption);
  font-weight: 500;
  cursor: pointer;
  border: 1px solid var(--mi-border);
  background: var(--mi-card);
  color: var(--mi-text);
}
.solve-top-btn:hover {
  background: var(--mi-blue-light);
  border-color: var(--mi-blue-deep);
}
.solve-top-btn.ghost {
  background: transparent;
  border-color: transparent;
  color: var(--mi-text-2);
}
.solve-top-btn.ghost:hover {
  background: var(--mi-bg);
}
.solve-body {
  display: flex;
  flex-direction: column;
  gap: var(--mi-sp-3);
}
.step-panel {
  border-radius: 8px;
  border: 1px solid var(--mi-border);
  background: var(--mi-card);
  padding: var(--mi-sp-3) var(--mi-sp-3);
  display: flex;
  flex-direction: column;
  gap: var(--mi-sp-2);
}
.step-panel.locked {
  border-style: dashed;
  background: var(--mi-bg);
}
.step-head {
  display: flex;
  align-items: center;
  gap: var(--mi-sp-2);
}
.step-num-badge {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--mi-cat-blue) 18%, var(--mi-bg));
  color: var(--mi-cat-blue);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--mi-fs-caption);
  font-weight: 500;
  flex-shrink: 0;
}
.step-head-title {
  font-size: var(--mi-fs-label);
  font-weight: 500;
  color: var(--mi-text);
  flex: 1;
}
.step-reveal-btn {
  padding: 2px var(--mi-sp-2);
  border-radius: 4px;
  font-size: var(--mi-fs-caption);
  font-weight: 500;
  cursor: pointer;
  border: 1px solid color-mix(in srgb, var(--mi-cat-blue) 30%, var(--mi-bg));
  background: color-mix(in srgb, var(--mi-cat-blue) 9%, var(--mi-bg));
  color: var(--mi-cat-blue);
}
.step-reveal-btn:hover {
  background: color-mix(in srgb, var(--mi-cat-blue) 18%, var(--mi-bg));
}
.step-hint-box {
  display: flex;
  align-items: flex-start;
  gap: var(--mi-sp-2);
  font-size: var(--mi-fs-caption);
  color: var(--mi-text-2);
  background: var(--mi-warn-fill);
  padding: var(--mi-sp-2) var(--mi-sp-2);
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--mi-warn-edge) 45%, var(--mi-bg));
}
.hint-bullet {
  flex-shrink: 0;
}
.hint-text {
  line-height: 1.5;
}
.step-unlocked-content {
  display: flex;
  flex-direction: column;
  gap: var(--mi-sp-2);
  margin-top: var(--mi-sp-1);
}
.step-detail-text {
  font-size: var(--mi-fs-label);
  line-height: 1.6;
  color: var(--mi-text);
}
.step-code-block {
  margin: 0;
  padding: var(--mi-sp-2) var(--mi-sp-3);
  background: #0f172a;
  color: #f8fafc;
  border-radius: 6px;
  font-family: var(--mi-code, monospace);
  font-size: var(--mi-fs-caption);
  overflow-x: auto;
}

</style>
