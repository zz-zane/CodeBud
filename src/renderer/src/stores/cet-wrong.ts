/**
 * 四六级错题集（docs/40 §1）。错题从已交卷记录现算（shared/cet6-wrong.ts），这里只负责：
 * 把已交卷试卷的题目载进来（和做题页同一个地址，桌面 / 手机都能取）、记重做结果。
 * 重做结果写在那套卷记录的 drill 里，走现成的 saveRecord 通道（手机电脑同步也是现成的）。
 */
import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { Cet6Exam, CetLevel } from '../../../shared/cet6'
import { applyDrill, masteredCount, typeAccuracy, weakestType, wrongItems, type CetPaper, type CetWrongItem } from '../../../shared/cet6-wrong'
import { assetBase } from '../lib/asset-base'
import { toast } from '../components/base/toast'
import { CET_WRONG } from '../lib/copy'
import { useCetStore } from './cet6'
import { useProgressStore } from './progress'

function defineWrongStore(level: CetLevel) {
  return defineStore(`cet-wrong-${level}`, () => {
    const cet = useCetStore(level)
    const exams = shallowRef<Record<string, Cet6Exam>>({})
    const loading = ref(false)

    async function load(): Promise<void> {
      if (!cet.catalogLoaded) await cet.loadCatalog()
      await cet.loadState()
      await ensureExams()
    }

    /** 载入还没载过的已交卷试卷；某套取不到（断网的手机等）就先跳过，不报错。记录变了（手机交卷同步过来）再调一次即可 */
    async function ensureExams(): Promise<void> {
      const missing = Object.entries(cet.records).filter(([id, r]) => r.submitted && !exams.value[id]).map(([id]) => id)
      if (missing.length === 0) return
      loading.value = true
      try {
        const got = await Promise.all(missing.map(async (id) => {
          const meta = cet.metas.find((m) => m.id === id)
          try {
            const resp = await fetch(`${assetBase()[level]}data/${meta ? meta.file : `exams/${id}.json`}`)
            return resp.ok ? ([id, (await resp.json()) as Cet6Exam] as const) : null
          } catch {
            return null
          }
        }))
        const next = { ...exams.value }
        for (const pair of got) if (pair) next[pair[0]] = pair[1]
        exams.value = next
      } finally {
        loading.value = false
      }
    }

    const papers = computed<CetPaper[]>(() =>
      Object.entries(cet.records).flatMap(([id, record]) => (record.submitted && exams.value[id] ? [{ exam: exams.value[id], record }] : []))
    )
    const items = computed(() => wrongItems(papers.value))
    const accuracy = computed(() => typeAccuracy(papers.value))
    const weakest = computed(() => weakestType(accuracy.value))
    const mastered = computed(() => masteredCount(papers.value))

    /** 记一题重做结果；写盘失败就提示，界面上那题保持原样 */
    async function settle(item: CetWrongItem, right: boolean): Promise<boolean> {
      const cur = cet.records[item.exam.id]
      if (!cur) return false
      // cur 取自响应式 records，answers / marks 是嵌套代理：toIpc 只剥外层会 DataCloneError，整份按 JSON 复制成纯数据
      const next = applyDrill(JSON.parse(JSON.stringify(cur)) as typeof cur, item.question.id, right)
      try {
        await window.miai[level].saveRecord(item.exam.id, next)
        cet.records = { ...cet.records, [item.exam.id]: next }
        void useProgressStore().markStudiedToday()
        return true
      } catch (err) {
        console.error(`[${level}] drill save failed`, err)
        toast(CET_WRONG.SAVE_FAILED, 'error')
        return false
      }
    }

    return { loading, papers, items, accuracy, weakest, mastered, load, ensureExams, settle }
  })
}

export const useCet6WrongStore = defineWrongStore('cet6')
export const useCet4WrongStore = defineWrongStore('cet4')
export function useCetWrongStore(level: CetLevel) {
  return level === 'cet4' ? useCet4WrongStore() : useCet6WrongStore()
}
