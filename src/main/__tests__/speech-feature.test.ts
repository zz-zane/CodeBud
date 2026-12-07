import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MainContext } from '../context'
import { IPC } from '../../shared/ipc-channels'
import { lookupHandler } from '../ipc'
import { speechFeature } from '../features/speech'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn }))

function fakeChild() {
  return Object.assign(new EventEmitter(), {
    stdout: new PassThrough(), stdin: new PassThrough(), kill: vi.fn()
  })
}
const available = () => lookupHandler(IPC.speechHasEnglish)!({}, [])

describe.skipIf(process.platform !== 'win32')('PowerShell speech lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    speechFeature.register({} as MainContext)
  })
  afterEach(() => {
    speechFeature.dispose?.()
    vi.useRealTimers()
    spawn.mockReset()
  })

  it('restarts after a synchronous spawn failure and a subsequent crash', async () => {
    const first = fakeChild(), next = fakeChild()
    spawn.mockImplementationOnce(() => { throw new Error('spawn failed') })
      .mockReturnValueOnce(first).mockReturnValueOnce(next)
    await expect(available()).resolves.toBe(false)
    const retry = available()
    first.stdout.write('READY\r\n')
    await expect(retry).resolves.toBe(true)
    first.emit('exit')
    const restarted = available()
    next.stdout.write('READY\r\n')
    await expect(restarted).resolves.toBe(true)
    next.emit('exit')
  })

  it('kills the child when the app quits during startup', async () => {
    const child = fakeChild()
    spawn.mockReturnValueOnce(child)
    const pending = available()
    speechFeature.dispose?.()
    expect(child.kill).toHaveBeenCalled()
    child.emit('exit')
    await expect(pending).resolves.toBe(false)
  })

  it('accepts a split readiness line and passes text only on stdin', async () => {
    const child = fakeChild()
    spawn.mockReturnValueOnce(child)
    const pending = available()
    child.stdout.write('REA')
    child.stdout.write('DY\r\n')
    await vi.advanceTimersByTimeAsync(15_001)
    await expect(pending).resolves.toBe(true)
    const text = 'example "$word"\r\nsecond line'
    await lookupHandler(IPC.speechSpeak)!({}, [text])
    expect(child.stdin.read()?.toString()).toBe('example "$word" second line\n')
    expect(spawn.mock.calls[0][1].join(' ')).not.toContain('example')
    child.emit('exit')
  })
})
