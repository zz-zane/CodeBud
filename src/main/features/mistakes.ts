import { handle } from '../ipc'
import { IPC } from '../../shared/ipc-channels'
import { AI_APP } from '../../shared/copy'
import { assertSupportedVersion } from '../../shared/data-version'
import {
  applyMistakeOp, applySorted, buildSortPrompt, emptyMistakes, MISTAKES_VERSION, normalizeMistakes, parseMistakeOp,
  type MistakeFile, type MistakeSortResult
} from '../../shared/mistakes'
import { createJsonStore } from '../store/json-store'
import type { MainFeature } from '../context'

/** 常犯错误（code-mistakes.json，docs/47 §1）。主进程是唯一写方；规则全在 shared/mistakes.ts */
export const mistakesFeature: MainFeature = {
  name: 'mistakes',
  register(ctx) {
    const store = createJsonStore<MistakeFile>(ctx.storageDir, 'code-mistakes.json')
    const read = (): MistakeFile => {
      const raw = store.read()
      return raw === null ? emptyMistakes() : normalizeMistakes(raw)
    }
    const write = (file: MistakeFile): MistakeFile => {
      assertSupportedVersion(store.read(), MISTAKES_VERSION)
      store.write(file)
      return file
    }
    handle(IPC.mistakesGet, (): MistakeFile => read())
    handle(IPC.mistakesApply, (_e, raw: unknown): MistakeFile => {
      const op = parseMistakeOp(raw)
      if (!op) throw new Error('invalid mistake op')
      return write(applyMistakeOp(read(), op, new Date().toISOString()))
    })

    let sorting: Promise<MistakeSortResult> | null = null
    handle(IPC.mistakesSort, (): Promise<MistakeSortResult> => (sorting ??= sort().finally(() => { sorting = null })))
    async function sort(): Promise<MistakeSortResult> {
      const asked = read()
      if (!asked.pending.length) return { ok: false, reason: 'empty' }
      let answer: string
      try {
        answer = await ctx.study.promptOnce(buildSortPrompt(asked), new AbortController().signal, 'mistakes-sort')
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        return { ok: false, reason: msg.includes(AI_APP.ERR_KEY_REQUIRED) || /401|403|unauthorized/i.test(msg) ? 'no-key' : 'network' }
      }
      // 等 AI 的时候可能又记了新的：套在最新的那份上
      const next = applySorted(read(), answer, new Date().toISOString())
      return next ? { ok: true, file: write(next) } : { ok: false, reason: 'bad-response' }
    }
  }
}
