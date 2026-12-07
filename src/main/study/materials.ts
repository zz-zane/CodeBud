import { STUDY_TEXT } from '../../shared/study-copy'
import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { extractDocumentText } from '../ai/document-text'
import type { StudyMaterial, StudyPlan, StudyTask } from '../../shared/study-companion'
import { idInput, objectInput, StudyStore, textInput } from './store'

const MAX_FILE_BYTES = 25 * 1024 * 1024
const MAX_TEXT = 2_000_000

export async function importStudyMaterial(store: StudyStore, file: string): Promise<StudyMaterial> {
  if (!statSync(file).isFile() || statSync(file).size > MAX_FILE_BYTES) throw new Error(STUDY_TEXT.MATERIAL_FILE_TOO_LARGE)
  const extension = extname(file).toLowerCase()
  if (!['.md', '.txt', '.pdf', '.docx'].includes(extension)) throw new Error(STUDY_TEXT.MATERIAL_FORMAT_UNSUPPORTED)
  const bytes = readFileSync(file)
  // PDF / Word / 文本统一走 document-text（AI 聊天框附件同一套，docs/44 §1）
  const text = await extractDocumentText(basename(file), bytes)
  if (!text.trim() || text.length > MAX_TEXT || text.includes('\0')) throw new Error(STUDY_TEXT.MATERIAL_TEXT_INVALID)
  const id = randomUUID()
  const dir = join(store.directory, 'study-materials', id)
  const material: StudyMaterial = { id, name: basename(file), kind: extension.slice(1), charCount: text.length, createdAt: Date.now(), status: 'ready' }
  try {
    mkdirSync(dir, { recursive: true })
    copyFileSync(file, join(dir, `original${extension}`))
    writeFileSync(join(dir, 'content.txt'), text, 'utf8')
    store.update(state => { state.materials.push(material) })
  } catch (error) {
    rmSync(dir, { recursive: true, force: true }) // 没登记进教材清单的副本谁也找不到，留着只占空间
    throw error
  }
  return material
}

export function readStudyMaterial(store: StudyStore, value: unknown): { text: string } {
  const id = idInput(value)
  if (!store.read().materials.some(material => material.id === id && material.status === 'ready')) throw new Error(STUDY_TEXT.MATERIAL_NOT_READY)
  return { text: readFileSync(join(store.directory, 'study-materials', id, 'content.txt'), 'utf8') }
}

type MaterialText = { id: string; name: string; text: string }
type CachedMaterial = { mtimeMs: number; size: number; book: MaterialText }
// 每个 StudyStore 最多保留八本教材，文件被删除或替换时重新读取。
const textCaches = new WeakMap<StudyStore, Map<string, CachedMaterial>>()

export function readyMaterialTexts(store: StudyStore, ids?: readonly string[]): MaterialText[] {
  const ready = store.read().materials.filter(m => m.status === 'ready')
  const cache = textCaches.get(store) ?? new Map<string, CachedMaterial>()
  textCaches.set(store, cache)
  for (const id of cache.keys()) {
    if (!ready.some(m => m.id === id)) cache.delete(id)
  }

  const out: MaterialText[] = []
  for (const m of ready) {
    if (ids && !ids.includes(m.id)) continue
    const path = join(store.directory, 'study-materials', m.id, 'content.txt')
    try {
      const { size, mtimeMs } = statSync(path)
      let entry = cache.get(m.id)
      if (!entry || entry.size !== size || entry.mtimeMs !== mtimeMs || entry.book.name !== m.name) {
        entry = { size, mtimeMs, book: { id: m.id, name: m.name, text: readFileSync(path, 'utf8') } }
      }
      cache.delete(m.id)
      cache.set(m.id, entry)
      if (cache.size > 8) cache.delete(cache.keys().next().value!)
      out.push(entry.book)
    } catch { cache.delete(m.id) }
  }
  return out
}

export function materialSections(text: string): Array<{ ref: string; text: string }> {
  const sections: Array<{ ref: string; text: string }> = []
  for (let offset = 0; offset < text.length; offset += 1800) {
    sections.push({ ref: `section-${sections.length + 1}`, text: text.slice(offset, offset + 1800) })
  }
  return sections
}

export async function generateStudyPlan(store: StudyStore, input: unknown, generate: (prompt: string) => Promise<string>): Promise<StudyPlan> {
  const data = objectInput(input)
  const materialId = idInput(data.materialId)
  const goal = textInput(data.goal, 2000)
  const material = store.read().materials.find(item => item.id === materialId)
  if (!material) throw new Error(STUDY_TEXT.MATERIAL_SELECT_FIRST)
  const sections = materialSections(readStudyMaterial(store, materialId).text)
  // Cover the whole book within a bounded prompt; never imply omitted text was read.
  const selected = sections.length <= 16 ? sections : Array.from({ length: 16 }, (_, n) => sections[Math.round(n * (sections.length - 1) / 15)])
  const prompt = STUDY_TEXT.PLAN_PROMPT(sections.length, selected.length, JSON.stringify({ material: material.name, goal, sections: selected }).replace(/</g, '\\u003c'))
  const raw = (await generate(prompt)).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  let parsed: Record<string, unknown>
  try { parsed = objectInput(JSON.parse(raw)) } catch { throw new Error(STUDY_TEXT.PLAN_JSON_INVALID) }
  const title = textInput(parsed.title, 300)
  if (!Array.isArray(parsed.tasks) || parsed.tasks.length < 1 || parsed.tasks.length > 30) throw new Error(STUDY_TEXT.PLAN_TASK_COUNT)
  const references = new Set(selected.map(section => section.ref))
  const tasks: StudyTask[] = parsed.tasks.map(value => {
    const task = objectInput(value)
    const sourceRef = textInput(task.sourceRef, 100)
    if (!references.has(sourceRef)) throw new Error(STUDY_TEXT.PLAN_REFERENCE_INVALID)
    return { id: randomUUID(), title: textInput(task.title, 300), description: textInput(task.description, 4000), sourceRef, status: 'todo' }
  })
  const plan: StudyPlan = { id: randomUUID(), title, materialId, tasks, createdAt: Date.now(), source: 'ai', draft: true }
  store.update(state => { state.plans.push(plan) })
  return plan
}

export function confirmStudyPlan(store: StudyStore, input: unknown): StudyPlan {
  const data = objectInput(input)
  const planId = idInput(data.planId)
  const title = textInput(data.title, 300).trim()
  if (!Array.isArray(data.tasks) || data.tasks.length < 1 || data.tasks.length > 30) throw new Error(STUDY_TEXT.PLAN_TASK_COUNT)
  const seen = new Set<string>()
  const edits = data.tasks.map((value) => {
    const task = objectInput(value)
    const id = idInput(task.id)
    if (seen.has(id)) throw new Error(STUDY_TEXT.TASK_DUPLICATE_ID)
    seen.add(id)
    return { id, title: textInput(task.title, 300).trim(), description: textInput(task.description, 4000, true).trim() }
  })
  return store.update((state) => {
    const plan = state.plans.find((item) => item.id === planId)
    if (!plan) throw new Error(STUDY_TEXT.PLAN_MISSING)
    if (!plan.draft) throw new Error(STUDY_TEXT.PLAN_NOT_DRAFT)
    const byId = new Map(plan.tasks.map((task) => [task.id, task]))
    plan.tasks = edits.map((edit) => {
      const orig = byId.get(edit.id)
      if (!orig) throw new Error(STUDY_TEXT.TASK_MISSING)
      return { ...orig, title: edit.title, description: edit.description }
    })
    plan.title = title
    plan.draft = false
    return { ...plan, tasks: plan.tasks.map((task) => ({ ...task })) }
  })
}

export function discardStudyPlan(store: StudyStore, input: unknown): void {
  const planId = idInput(input)
  store.update((state) => {
    const index = state.plans.findIndex((item) => item.id === planId)
    if (index < 0) throw new Error(STUDY_TEXT.PLAN_MISSING)
    if (!state.plans[index].draft) throw new Error(STUDY_TEXT.PLAN_NOT_DRAFT)
    state.plans.splice(index, 1)
  })
}

export function setStudyTaskStatus(store: StudyStore, input: unknown): void {
  const data = objectInput(input)
  const planId = idInput(data.planId)
  const taskId = idInput(data.taskId)
  if (!['todo', 'doing', 'done'].includes(data.status as string)) throw new Error(STUDY_TEXT.TASK_STATUS_INVALID)
  store.update(state => {
    const task = state.plans.find(plan => plan.id === planId)?.tasks.find(item => item.id === taskId)
    if (!task) throw new Error(STUDY_TEXT.TASK_MISSING)
    task.status = data.status as StudyTask['status']
  })
}

export function exportStudyVault(store: StudyStore, directory: string): void {
  mkdirSync(directory, { recursive: true })
  for (const note of store.read().notes) {
    const title = note.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '').slice(0, 80)
    const file = join(directory, `${note.id}-${title}.${note.format === 'html' ? 'html' : 'md'}`)
    const content = note.format === 'html' ? note.body : `# ${note.title}\n\n${note.body}\n\n<!-- tags: ${note.tags.join(', ')}; archived: ${!!note.archived} -->\n`
    writeFileSync(file, content, { encoding: 'utf8', flag: 'wx' })
  }
}
