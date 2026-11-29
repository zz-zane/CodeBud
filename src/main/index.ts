import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { packagedDataDir } from './data-path'

// Set the profile before the app creates stores or acquires its single-instance lock.
if (app.isPackaged) {
  const data = packagedDataDir(
    app.getPath('exe'),
    process.env.PORTABLE_EXECUTABLE_DIR,
    process.env.MIAI_DATA_DIR
  )
  // 建不了（装在只读目录）就交给 app.ts 的可写预检弹中文提示，别在这里抛未捕获异常
  try { mkdirSync(data, { recursive: true }) } catch { /* reported by ensureStorageWritableOrExit */ }
  app.setPath('userData', data)
  app.setPath('sessionData', data)
}

// 主进程入口：启动应用本体
// eslint-disable-next-line @typescript-eslint/no-var-requires
require('./app')
