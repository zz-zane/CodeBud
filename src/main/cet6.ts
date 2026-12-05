// 四级与六级真题（docs/27）：各等级独立存档和协议。
// data 主机提供随应用打包的试卷与附图；media 主机从各自的音频目录提供 Range 读取。
import { app, BrowserWindow, dialog, protocol } from 'electron'
import type { IpcMainInvokeEvent, OpenDialogOptions } from 'electron'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { extname, join, relative } from 'node:path'
import { Readable } from 'node:stream'
import { CET6_MAIN } from '../shared/copy'
import { assertSupportedVersion, NewerDataVersionError } from '../shared/data-version'
import {
  CET6_EXAM_ID,
  CET6_LIMITS,
  CURRENT_CET6_VERSION,
  migrateCet6File,
  sanitizeRecord,
  type Cet6AiGrade,
  type Cet6Mode,
  type Cet6File,
  type Cet6MediaStatus,
  type CetLevel,
  type Cet6State
} from '../shared/cet6'
import { createJsonStore, preserveCorruptFile, type JsonStore } from './store/json-store'
import { corsHeaders, mimeFor, parseRange, pathFence, resolveUnder } from './file-protocol'


type ResponseBody = ConstructorParameters<typeof Response>[0]

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

export interface Cet6Service {
  load(): Cet6File
  mediaStatus(): Cet6MediaStatus
  state(): Cet6State
  saveRecord(examId: unknown, record: unknown): void
  gradeMatches(examId: unknown, questionId: string, answer: string): boolean
  saveAiGrade(examId: unknown, questionId: unknown, answer: string, grade: Cet6AiGrade): Cet6AiGrade | null
  resetRecord(examId: unknown): void
  setMediaRoot(root: string): Cet6MediaStatus
  setLastMode(mode: unknown): Cet6Mode
  mediaRoot(): string | null
}

export function createCet6Service(dir: string, level: CetLevel = 'cet6'): Cet6Service {
  const store: JsonStore<Cet6File> = createJsonStore<Cet6File>(dir, `${level}.json`, {
    validate(value) {
      try { migrateCet6File(value); return true }
      catch (error) { return error instanceof NewerDataVersionError }
    }
  })
  const file = join(dir, `${level}.json`)
  function load(): Cet6File {
    const raw = store.read()
    if (raw === null) {
      return { version: CURRENT_CET6_VERSION, mediaRoot: null, lastMode: 'practice', records: {} }
    }
    try { return migrateCet6File(raw) }
    catch (error) {
      if (error instanceof NewerDataVersionError) {
        try { return { ...migrateCet6File({ ...raw, version: CURRENT_CET6_VERSION }), version: raw.version } }
        catch { throw error }
      }
      if (existsSync(file)) preserveCorruptFile(file, error)
      return { version: CURRENT_CET6_VERSION, mediaRoot: null, lastMode: 'practice', records: {} }
    }
  }

  function mediaRoot(): string | null {
    return load().mediaRoot
  }

  function mediaStatus(): Cet6MediaStatus {
    const root = mediaRoot()
    return { root, ok: root !== null && isDir(root) }
  }

  function assertId(examId: unknown): string {
    if (typeof examId !== 'string' || !CET6_EXAM_ID.test(examId)) throw new Error(`${level}: invalid exam id`)
    return examId
  }

  return {
    load,
    mediaStatus,
    mediaRoot,
    state: () => {
      const cur = load()
      return { records: cur.records, media: mediaStatus(), lastMode: cur.lastMode, ...(cur.version > CURRENT_CET6_VERSION ? { readOnlyNewer: true } : {}) }
    },
    saveRecord(examId, record) {
      const id = assertId(examId)
      const clean = sanitizeRecord(record)
      if (!clean) throw new Error(`${level}: invalid record`)
      const cur = load()
      assertSupportedVersion(cur, CURRENT_CET6_VERSION)
      const prevGrades = cur.records[id]?.aiGrades
      const merged = { ...cur.records[id], ...clean, ...(!clean.aiGrades && prevGrades ? { aiGrades: prevGrades } : {}) }
      store.write({ ...cur, records: { ...cur.records, [id]: merged } })
    },
    gradeMatches(examId, questionId, answer) {
      const current = load()
      assertSupportedVersion(current, CURRENT_CET6_VERSION)
      const record = current.records[assertId(examId)]
      return !!record?.submitted && record.answers[questionId] === answer
    },
    saveAiGrade(examId, questionId, answer, grade) {
      const id = assertId(examId)
      if (typeof questionId !== 'string' || !questionId || questionId.length > CET6_LIMITS.keyLength) {
        throw new Error(`${level}: invalid question id`)
      }
      const cur = load()
      assertSupportedVersion(cur, CURRENT_CET6_VERSION)
      const base = cur.records[id]
      if (!base?.submitted || base.answers[questionId] !== answer) return null
      const sanitized = sanitizeRecord({ ...base, aiGrades: { ...base.aiGrades, [questionId]: grade } })
      const stored = sanitized?.aiGrades?.[questionId]
      if (!sanitized || !stored) throw new Error(`${level}: invalid ai grade`)
      store.write({ ...cur, records: { ...cur.records, [id]: sanitized } })
      return stored
    },
    resetRecord(examId) {
      const id = assertId(examId)
      const cur = load()
      assertSupportedVersion(cur, CURRENT_CET6_VERSION)
      const { [id]: _drop, ...rest } = cur.records
      void _drop
      store.write({ ...cur, records: rest })
    },
    setLastMode(mode) {
      if (mode !== 'practice' && mode !== 'exam') throw new Error(`${level}: invalid mode`)
      const cur = load()
      assertSupportedVersion(cur, CURRENT_CET6_VERSION)
      store.write({ ...cur, lastMode: mode })
      return mode
    },
    setMediaRoot(root) {
      const cur = load()
      assertSupportedVersion(cur, CURRENT_CET6_VERSION)
      store.write({ ...cur, mediaRoot: root })
      return mediaStatus()
    }
  }
}

export interface Cet6AssetRequest {
  kind: 'data' | 'media'
  /** 以 / 开头的相对路径（如 /exams/x.json），尚未解码 */
  pathname: string
  method: string
  range: string | null
}

/**
 * 试卷数据 / 听力音频 → Response。与传输无关：各等级的桌面协议与手机连接的
 * HTTP 路由各包一层，路径围栏与 Range 只此一份实现。
 * `extra`：传输层自己要加的头（协议加 CORS 头；HTTP 不开 CORS，只带 Accept-Ranges）。
 */
const AUDIO_EXT = new Set(['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.oga', '.opus', '.flac', '.wma'])

/** target 相对 base 的路径；不在 base 里时返回含 '..' 的路径，交给 resolveUnder 判越界 */
function relativeTo(base: string, target: string): string {
  return relative(base, target) || '.'
}

export async function cet6AssetResponse(
  req: Cet6AssetRequest,
  roots: { dataRoot: string; mediaRoot: string | null },
  extra: Record<string, string>
): Promise<Response> {
  const deny = (status: number, why: string): Response =>
    new Response(why, { status, headers: { ...extra, 'Content-Type': 'text/plain' } })
  const method = req.method || 'GET'
  if (method !== 'GET' && method !== 'HEAD') return deny(405, 'method not allowed')

  const fence = pathFence(req.pathname)
  if (!fence.ok) return deny(403, fence.why)
  const root = req.kind === 'data' ? roots.dataRoot : roots.mediaRoot
  if (!root) return deny(404, 'no media root')
  const full = resolveUnder(root, fence.segs)
  if (!full) return deny(403, 'outside-root')
  // 听力目录是用户自选的任意文件夹：只放音频，且按真实路径（解开快捷方式 / 符号链接后）再确认还在目录里，
  // 免得手机连接经由这里读到目录外或非音频文件（2026-12-05 Codex 后端检查）
  if (req.kind === 'media') {
    if (!AUDIO_EXT.has(extname(full).toLowerCase())) return deny(403, 'not-audio')
    try {
      if (!resolveUnder(await realpath(root), [relativeTo(await realpath(root), await realpath(full))])) return deny(403, 'outside-root')
    } catch {
      return deny(404, 'not found')
    }
  }

  let st
  try {
    st = await stat(full)
  } catch {
    return deny(404, 'not found')
  }
  if (!st.isFile()) return deny(404, 'not a file')

  const size = st.size
  const base = { ...extra, 'Content-Type': mimeFor(full), 'Cache-Control': 'no-store' }
  const range = parseRange(req.range, size)
  if (range === 'invalid') {
    return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } })
  }
  if (range) {
    const len = range.end - range.start + 1
    const headers = { ...base, 'Content-Range': `bytes ${range.start}-${range.end}/${size}`, 'Content-Length': String(len) }
    if (method === 'HEAD') return new Response(null, { status: 206, headers })
    const body = Readable.toWeb(createReadStream(full, { start: range.start, end: range.end }))
    return new Response(body as unknown as ResponseBody, { status: 206, headers })
  }
  const headers = { ...base, 'Content-Length': String(size) }
  if (method === 'HEAD') return new Response(null, { status: 200, headers })
  return new Response(Readable.toWeb(createReadStream(full)) as unknown as ResponseBody, { status: 200, headers })
}

/** 内置试卷目录（随应用打包）；依赖 app.getAppPath()，所以是函数不是常量 */
export function cet6DataRoot(level: CetLevel = 'cet6'): string {
  return join(app.getAppPath(), 'content', level)
}

/** 必须在 app ready 之后、窗口出生之前调用（scheme 特权已在 registerSchemePrivileges 里注册） */
export function installCet6Protocol(mediaRootOf: () => string | null, level: CetLevel = 'cet6'): void {
  protocol.handle(`miai-${level}`, async (request) => {
    const cors = corsHeaders()
    const deny = (status: number, why: string): Response =>
      new Response(why, { status, headers: { ...cors, 'Content-Type': 'text/plain' } })
    let u: URL
    try {
      u = new URL(request.url)
    } catch {
      return deny(400, 'bad url')
    }
    const method = request.method || 'GET'
    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (u.host !== 'data' && u.host !== 'media') return deny(404, 'unknown host')
    return cet6AssetResponse(
      { kind: u.host, pathname: u.pathname, method, range: request.headers.get('range') },
      { dataRoot: cet6DataRoot(level), mediaRoot: mediaRootOf() },
      cors
    )
  })
}

/** 弹目录选择框；取消 = 保持原状。IPC 注册在 features/cet6.ts（ipc-contract 测试对账） */
export async function pickCet6MediaRoot(event: IpcMainInvokeEvent, svc: Cet6Service, level: CetLevel = 'cet6'): Promise<Cet6MediaStatus> {
  const win = BrowserWindow.fromWebContents(event.sender)
  const options: OpenDialogOptions = { title: level === 'cet4' ? CET6_MAIN.PICK_CET4_MEDIA_TITLE : CET6_MAIN.PICK_MEDIA_TITLE, properties: ['openDirectory'] }
  const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  const picked = filePaths[0]
  return canceled || !picked ? svc.mediaStatus() : svc.setMediaRoot(picked)
}
