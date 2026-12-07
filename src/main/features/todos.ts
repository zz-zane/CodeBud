import { handle } from '../ipc'
import { IPC } from '../../shared/ipc-channels'
import { emptyTodoFile, normalizeTodoFile, type TodoFile } from '../../shared/today-todo'
import { createJsonStore } from '../store/json-store'
import { assertSupportedVersion } from '../../shared/data-version'
import type { MainFeature } from '../context'

/**
 * 「今天」页每日待办（today-todos.json，v1）。渲染层是唯一写方：先重读最新的再改再整份存；
 * 这里只做读口 / 写口归一化（坏条目丢掉、同一步骤只留一条），所以桌面和手机同时加同一步骤也不会重复。
 * shortcut: 无版本戳，两端在同一瞬间（读到存之间的几毫秒）都改才可能丢一次；要彻底杜绝时改成 memo 那套 StampedDoc。
 */
export const todosFeature: MainFeature = {
  name: 'todos',
  register(ctx) {
    const store = createJsonStore<TodoFile>(ctx.storageDir, 'today-todos.json')
    const read = (): TodoFile => {
      const raw = store.read()
      return raw === null ? emptyTodoFile() : normalizeTodoFile(raw)
    }
    handle(IPC.todosGet, (): TodoFile => read())
    handle(IPC.todosSave, (_e, raw: unknown): TodoFile => {
      const file = normalizeTodoFile(raw)
      assertSupportedVersion(store.read(), 1) // 盘上是更新版本程序写的：拒绝降版写回，免得抹掉新版字段
      store.write(file)
      return file
    })
  }
}
