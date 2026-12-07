/** 常犯错误（docs/47 §1）：主进程是唯一写方，这里只缓存最新的一份并转发操作。手机端只读 */
import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { toIpc } from '../lib/ipc-safe'
import { today } from '../lib/day-clock'
import { isRemote } from '../lib/asset-base'
import { emptyMistakes, shouldAutoSort, splitMistakes, type MistakeFile, type MistakeOp, type MistakeSortResult } from '../../../shared/mistakes'

export const useMistakesStore = defineStore('mistakes', () => {
  const file = shallowRef<MistakeFile>(emptyMistakes())
  const loaded = ref(false)
  const sorting = ref(false)
  let triedAt = 0

  async function load(): Promise<void> {
    try {
      file.value = await window.miai.mistakes.get()
      loaded.value = true
      void autoSort()
    } catch (err) {
      console.error('[mistakes] load failed', err)
    }
  }

  /** 记录类操作失败只写日志：不能因为记不上就打断写代码 */
  async function apply(op: MistakeOp): Promise<MistakeFile | null> {
    if (isRemote()) return null
    try {
      file.value = await window.miai.mistakes.apply(toIpc(op))
      if (op.op === 'pend' || op.op === 'auto') void autoSort()
      return file.value
    } catch (err) {
      console.error('[mistakes] save failed', err)
      return null
    }
  }

  async function sort(): Promise<MistakeSortResult> {
    sorting.value = true
    try {
      const r = await window.miai.mistakes.sort()
      if (r.ok) file.value = r.file
      return r
    } catch {
      return { ok: false, reason: 'network' }
    } finally {
      sorting.value = false
    }
  }

  /** 静默整理：没配 AI、断网都不提示；失败后一小时内不再试 */
  async function autoSort(): Promise<void> {
    if (isRemote() || sorting.value || Date.now() - triedAt < 3_600_000 || !shouldAutoSort(file.value, Date.now())) return
    triedAt = Date.now()
    await sort()
  }

  const split = computed(() => {
    void today.value // 跨天后重算「14 天没再犯」
    return splitMistakes(file.value, Date.now())
  })
  const active = computed(() => split.value.active)
  const done = computed(() => split.value.done)

  return { file, loaded, sorting, load, apply, sort, active, done }
})
