/** JSON 原子写存储：损坏文件先留副本，成功后才恢复备份。 */
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs'
import { randomUUID } from 'node:crypto'
import { join } from 'path'
import { DATA_STORE } from '../../shared/copy'

export interface JsonStore<T> {
  read(): T | null
  write(data: T): void
}

export function preserveCorruptFile(file: string, reason: unknown): string {
  const saved = `${file}.corrupt-${Date.now()}-${randomUUID()}`
  console.error('[miai] invalid data file:', file, reason)
  try {
    copyFileSync(file, saved, constants.COPYFILE_EXCL)
    console.error('[miai] original preserved:', saved)
  } catch (error) {
    console.error('[miai] failed to preserve original:', file, error)
    throw new Error(DATA_STORE.UNREADABLE, { cause: error })
  }
  return saved
}

export function createJsonStore<T>(dir: string, name: string, options: { validate?: (value: unknown) => boolean } = {}): JsonStore<T> {
  const file = join(dir, name)
  const bak = file + '.bak'
  const tmp = file + '.tmp'
  /** 本进程里已经留过副本的坏文件（路径+大小+修改时间）：同一个坏文件每次 read 都再复制一份会把磁盘塞满 */
  const preserved = new Set<string>()
  function preserveOnce(path: string, reason: unknown): void {
    const st = statSync(path)
    const key = `${path}:${st.size}:${st.mtimeMs}`
    if (preserved.has(key)) return
    preserveCorruptFile(path, reason)
    preserved.add(key)
  }
  function parses(path: string): boolean {
    try { parse(path); return true } catch { return false }
  }

  function parse(path: string): T {
    const value: unknown = JSON.parse(readFileSync(path, 'utf-8'))
    if (value === null) throw new Error('JSON root is null')
    if (options.validate && !options.validate(value)) throw new Error('JSON root has invalid shape')
    return value as T
  }

  function read(): T | null {
    if (!existsSync(file) && !existsSync(bak)) return null
    let mainError: unknown
    if (existsSync(file)) {
      try { return parse(file) } catch (error) { mainError = error }
    }
    let backup: T | undefined
    let backupError: unknown
    if (existsSync(bak)) {
      try { backup = parse(bak) } catch (error) { backupError = error }
    }
    if (mainError) preserveOnce(file, mainError)
    if (backupError) preserveOnce(bak, backupError)
    if (backup === undefined) return null
    copyFileSync(bak, file)
    return backup
  }

  function write(data: T): void {
    if (existsSync(file) || existsSync(bak)) read()
    mkdirSync(dir, { recursive: true })
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8')
    // 只备份读得通的主文件：主文件和备份都坏时，别用坏文件覆盖备份（坏文件已另存副本）
    if (existsSync(file) && parses(file)) copyFileSync(file, bak)
    renameSync(tmp, file)
  }

  return { read, write }
}

/** 文件来自更新版本的程序（version 比本程序认识的大）：读口不得把它降版回写，否则会抹掉新版字段。 */
export function isNewerFile(raw: unknown, current: number): boolean {
  const v = (raw as { version?: unknown } | null)?.version
  return typeof v === 'number' && v > current
}
