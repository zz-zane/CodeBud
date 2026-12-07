import { expect, it, vi } from 'vitest'
import { IPC } from '../../shared/ipc-channels'
import type { WrongBookFile } from '../../shared/types'
import type { MainContext } from '../context'
import { wrongbookFeature } from '../features/wrongbook'
import { lookupHandler } from '../ipc'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

it('merges interleaved desktop and remote updates against the current v2 file', () => {
  const key = 'common-01:q1'
  let disk: WrongBookFile = { version: 1, entries: [] }
  const store = { read: () => disk, write: (file: WrongBookFile) => { disk = file } }
  wrongbookFeature.register({ stores: { wrongbook: store } } as unknown as MainContext)
  const invoke = (channel: string, ...args: unknown[]) => lookupHandler(channel)!({}, args)
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-12-05T15:00:00Z'))
    invoke(IPC.wrongbookRecord, [{ key }])
    expect(disk.version).toBe(2)
    expect(invoke(IPC.wrongbookClear, [key])).toEqual({ pending: [key], cleared: [] })
    invoke(IPC.wrongbookUpdate, [{ key, patch: { hole: true } }])
    vi.setSystemTime(new Date('2026-12-05T16:00:00Z'))
    expect(invoke(IPC.wrongbookClear, [key])).toEqual({ pending: [], cleared: [key] })
    expect(disk.entries[0]).toMatchObject({ hole: true, cleared: true, wrongCount: 1 })
    expect(disk.entries[0].firstCorrectAt).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})
