import { describe, expect, it } from 'vitest'
import { IPC } from '../ipc-channels'
import { isSyncDoc, SYNC_DOCS, syncDocOf } from '../sync-docs'

describe('双端即时同步：写口 → 数据份', () => {
  it('写口映射到对应的那一份，读口与其它通道不触发同步', () => {
    expect(syncDocOf(IPC.todosSave)).toBe('todos')
    expect(syncDocOf(IPC.profileSave)).toBe('profile')
    expect(syncDocOf(IPC.checkinSubmit)).toBe('profile')
    expect(syncDocOf(IPC.cet4SaveRecord)).toBe('cet4')
    expect(syncDocOf(IPC.studyEditTasks)).toBe('study')
    expect(syncDocOf(IPC.aiChatSend)).toBe('study')
    expect(syncDocOf(IPC.cet4GradeSubjective)).toBe('cet4')
    expect(syncDocOf(IPC.todosGet)).toBeNull()
    expect(syncDocOf(IPC.runnerRun)).toBeNull()
  })

  it('每一份都至少有一个写口；名字校验只认这几份', () => {
    for (const doc of SYNC_DOCS) expect(Object.values(IPC).some((ch) => syncDocOf(ch) === doc), doc).toBe(true)
    expect(isSyncDoc('todos')).toBe(true)
    expect(isSyncDoc('toString')).toBe(false)
    expect(isSyncDoc(1)).toBe(false)
  })
})
