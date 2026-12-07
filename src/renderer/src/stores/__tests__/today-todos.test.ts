import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useTodayTodosStore } from '../today-todos'
import { addTodo, emptyTodoFile, type TodoFile } from '../../../../shared/today-todo'

describe('待办：改动套在盘上最新的那份上', () => {
  let disk: TodoFile
  beforeEach(() => {
    setActivePinia(createPinia())
    disk = emptyTodoFile()
    ;(globalThis as unknown as { window: unknown }).window = { miai: { todos: { get: async () => disk, save: async (f: TodoFile) => (disk = f) } } }
  })

  it('另一端加过、本端还拿着旧列表时再加：两条都在；连着加两条也不丢', async () => {
    const s = useTodayTodosStore()
    await s.load()
    disk = addTodo(disk, { id: 'pc', title: '电脑加的', day: '2026-12-07', now: '2026-12-07T00:00:00Z' })
    await Promise.all([s.add('手机加的', '2026-12-07'), s.add('手机再加', '2026-12-07')])
    expect(disk.items.map((i) => i.title).sort()).toEqual(['手机再加', '手机加的', '电脑加的'].sort())
    expect(s.file).toEqual(disk)
  })
})
