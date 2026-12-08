<script setup lang="ts">
/**
 * 深浅主题开关（docs/48）：点一下或拖动滑块。整个样子只由一个进度 p 决定
 * （0 = 深色在左，1 = 浅色在右）：滑块位置、光弧的位置和颜色、点阵月亮打散后拼成太阳，
 * 整页也按同一个进度淡入淡出（lib/theme.ts 的 blendTheme）。
 * 它横跨两个主题，所以颜色写在这里，不走主题令牌。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { SETTINGS } from '../../lib/copy'
import { blendTheme, isDark, type ThemeBlend } from '../../lib/theme'
import { useSettingsStore } from '../../stores/settings'

const settings = useSettingsStore()
const root = ref<HTMLElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const hint = computed(() => (isDark.value ? SETTINGS.THEME_TO_LIGHT : SETTINGS.THEME_TO_DARK))

const GRID = 13
const ICON_PX = 17
type Dot = [x: number, y: number, alpha: number]
const cells = Array.from({ length: GRID * GRID }, (_, i) => [i % GRID, Math.floor(i / GRID)])
const MOON: Dot[] = [
  ...cells.flatMap(([x, y]): Dot[] => {
    if (Math.hypot(x - 5.2, y - 7) > 5.3) return []
    if (Math.hypot(x - 8, y - 4.8) > 4.5) return [[x, y, 1]]
    return (x + y) % 2 ? [] : [[x, y, 0.28]]
  }),
  [9, 0, 0.8], [12, 4, 0.7], [11, 1, 0.3], [12, 2, 0.8], [11, 2, 0.8]
]
const SUN: Dot[] = [
  ...cells.filter(([x, y]) => Math.hypot(x - 6, y - 6) < 3).map(([x, y]): Dot => [x, y, 1]),
  ...[[6, 0], [6, 1], [6, 11], [6, 12], [0, 6], [1, 6], [11, 6], [12, 6], [2, 2], [10, 2], [2, 10], [10, 10]].map(([x, y]): Dot => [x, y, 0.9])
]

let p = isDark.value ? 0 : 1
let raf = 0
let busy = false
let gone = false
let startedDark = false
let blend: ThemeBlend | null = null
let drag: AbortController | null = null

function show(next: number): void {
  p = next
  root.value?.style.setProperty('--p', String(p))
  blend?.seek(startedDark ? p : 1 - p)
  const el = canvas.value
  const ctx = el?.getContext('2d')
  if (!el || !ctx) return
  const size = Math.round(ICON_PX * window.devicePixelRatio)
  if (el.width !== size) el.width = el.height = size
  ctx.clearRect(0, 0, size, size)
  const cell = size / GRID
  const ease = p * p * (3 - 2 * p)
  const loose = Math.sin(Math.PI * p)
  const tone = Math.round(245 - 205 * ease)
  MOON.forEach(([mx, my, ma], i) => {
    const [sx, sy, sa] = SUN[i % SUN.length]
    const far = loose * (1 + (i * 37 % 10) / 3)
    ctx.fillStyle = `rgb(${tone} ${tone} ${tone} / ${ma + (sa - ma) * ease})`
    ctx.fillRect((mx + (sx - mx) * ease + Math.cos(i * 2.4) * far) * cell, (my + (sy - my) * ease + Math.sin(i * 2.4) * far) * cell, cell * 0.82, cell * 0.82)
  })
}

const calm = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** 把进度走完到 to，再做 done */
function glide(to: number, done?: () => void): void {
  cancelAnimationFrame(raf)
  const from = p
  const ms = calm() ? 0 : 160 + 400 * Math.abs(to - from)
  let t0 = 0
  const step = (now: number): void => {
    t0 ||= now
    const t = ms ? Math.min(1, (now - t0) / ms) : 1
    show(from + (to - from) * (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2))
    if (t < 1) raf = requestAnimationFrame(step)
    else done?.()
  }
  raf = requestAnimationFrame(step)
}

async function begin(): Promise<void> {
  busy = true
  startedDark = isDark.value
  const next = calm() ? null : await blendTheme(!startedDark).catch(() => null)
  if (gone) return next?.end()
  blend = next
  show(p)
}

function settle(light: boolean): void {
  if (gone) return
  if (light === startedDark) void settings.update({ theme: light ? 'light' : 'dark' })
  glide(light ? 1 : 0, () => {
    blend?.end()
    blend = null
    busy = false
    follow()
  })
}

/** 滑块跟上真正的主题：从设置页或别的设备换了，或滑行途中又被改了 */
function follow(): void {
  const to = isDark.value ? 0 : 1
  if (!busy && p !== to) glide(to)
}

let moved = false
function onDown(e: PointerEvent): void {
  if (busy || e.button !== 0 || !e.isPrimary) return
  moved = false
  const x0 = e.clientX
  const p0 = p
  const travel = (root.value?.getBoundingClientRect().width ?? 60) / 2
  let ready: Promise<void> | null = null
  drag = new AbortController()
  const { signal } = drag
  const drop = (): void => {
    drag?.abort()
    void ready?.then(() => settle(p > 0.5))
  }
  const mine = (then: (ev: PointerEvent) => void) => (ev: PointerEvent): void => { if (ev.pointerId === e.pointerId) then(ev) }
  // 淡入淡出期间页面元素收不到指针事件，所以听 window
  window.addEventListener('pointermove', mine((ev) => {
    if (!(ev.buttons & 1)) return drop() // 在窗口外松了手
    const dx = ev.clientX - x0
    if (!ready && (busy || Math.abs(dx) < 4)) return
    moved = true
    ready ??= begin()
    show(Math.min(1, Math.max(0, p0 + dx / travel)))
  }), { signal })
  window.addEventListener('pointerup', mine(drop), { signal })
  window.addEventListener('pointercancel', mine(drop), { signal })
  window.addEventListener('blur', drop, { signal })
}

async function onClick(e: MouseEvent): Promise<void> {
  // 拖完松手也会冒出一次 click；键盘触发的 detail 是 0
  if (busy || (e.detail && moved)) return
  await begin()
  settle(startedDark)
}

const redraw = (): void => show(p) // 挪到缩放不同的屏幕后图标重画
onMounted(() => {
  redraw()
  window.addEventListener('resize', redraw)
})
watch(isDark, follow)
onBeforeUnmount(() => {
  gone = true
  window.removeEventListener('resize', redraw)
  drag?.abort()
  cancelAnimationFrame(raf)
  blend?.end()
})
</script>

<template>
  <!-- mousedown.prevent：鼠标点过不留焦点，否则切回窗口时会冒出键盘焦点框 -->
  <button ref="root" type="button" class="theme-switch" :title="hint" :aria-label="hint" @mousedown.prevent @pointerdown="onDown" @click="onClick">
    <span class="knob">
      <svg class="halo" viewBox="0 0 32 32" aria-hidden="true"><rect x="-1.5" y="-1.5" width="35" height="35" rx="12.5" pathLength="100" /></svg>
      <span class="glass">
        <svg class="inner" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="11" pathLength="100" /></svg>
        <canvas ref="canvas" />
      </span>
      <svg class="line" viewBox="0 0 32 32" aria-hidden="true"><rect x="-1.5" y="-1.5" width="35" height="35" rx="12.5" pathLength="100" /></svg>
    </span>
  </button>
</template>

<style scoped>
/* 悬停时光弧往前滑一点：注册成数字才能过渡 */
@property --near {
  syntax: '<number>';
  inherits: true;
  initial-value: 0;
}
.theme-switch {
  --p: 0;
  --near: 0;
  --light: calc(var(--p) * 100%);
  --glow: color-mix(in oklab, #6675ff, #ffab1a var(--light));
  position: relative;
  flex-shrink: 0;
  width: 60px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 11px;
  background: color-mix(in srgb, #101114, #e2e0dc var(--light));
  box-shadow:
    inset 0 1px 3px color-mix(in srgb, rgb(0 0 0 / 0.6), rgb(0 0 0 / 0.18) var(--light)),
    0 1px 0 color-mix(in srgb, rgb(255 255 255 / 0.05), #ffffff var(--light));
  cursor: pointer;
  touch-action: none;
  transition: --near var(--mi-dur-slow) var(--mi-ease-out);
  view-transition-name: theme-switch;
}
.theme-switch:hover { --near: 1; }
.theme-switch:focus-visible { outline: 1.5px solid var(--mi-text-2); outline-offset: 3px; }
.knob {
  position: absolute;
  left: 2px;
  top: 2px;
  width: 26px;
  height: 26px;
  transform: translateX(calc(var(--p) * 30px));
}
svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
/* 光弧中心沿滑块边缘走：左下（深）→ 下 → 右 → 右上（浅） */
rect {
  fill: none;
  stroke: var(--glow);
  stroke-dasharray: 28 72;
  stroke-dashoffset: calc((-56 + 54 * var(--p) - 28 * var(--near) * (var(--p) - 0.5)) * 1px);
}
.halo { filter: blur(4.5px); }
.halo rect { stroke-width: 8; }
.inner { filter: blur(4px); }
.inner rect { stroke-width: 15; }
.line rect { stroke: color-mix(in oklab, var(--glow), #ffffff calc(60% - 45% * var(--p))); stroke-width: 1.5; stroke-linecap: round; }
.line { filter: drop-shadow(0 0 1.5px var(--glow)); }
.glass {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 9px;
  background: linear-gradient(
    color-mix(in srgb, #3b3c42, #fdfcfa var(--light)),
    color-mix(in srgb, #222327, #edeae5 var(--light))
  );
  box-shadow: inset 0 0 0 1px color-mix(in srgb, rgb(255 255 255 / 0.13), #ffffff var(--light));
}
canvas { position: relative; width: 17px; height: 17px; }
</style>
