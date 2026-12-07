import { expect, it, vi } from 'vitest'
import { runnerFeature } from '../../features/runner'
import { IPC } from '../../../shared/ipc-channels'
import type { RunIo } from '../runner'

const { handlers, jobs } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  jobs: [] as { io: RunIo; signal: AbortSignal; finish(): void }[]
}))
vi.mock('../../ipc', () => ({ handle: (name: string, fn: (...args: any[]) => any) => handlers.set(name, fn) }))
vi.mock('../../env/detect', () => ({ refreshLangs: async () => ({ report: { python: { found: true } }, rechecked: [] }) }))
vi.mock('../runner', async (load) => ({
  ...await load<typeof import('../runner')>(),
  enqueueRun: (_req: unknown, _env: unknown, signal: AbortSignal, io: RunIo) =>
    new Promise<void>(finish => jobs.push({ io, signal, finish }))
}))

it('stop A and start B: late cleanup of A cannot consume or discard B input', async () => {
  runnerFeature.register({ readConfig: () => ({ envCache: {} }) } as any)
  const event = { sender: { isDestroyed: () => false, send: vi.fn() } }
  const invoke = (name: string, ...args: unknown[]) => handlers.get(name)!(event, ...args)
  const start = () => invoke(IPC.runnerRun, { lang: 'python', code: '', interactive: true })
  const first = start()
  await vi.waitFor(() => expect(jobs).toHaveLength(1))
  const a = { write: vi.fn(), end: vi.fn() }
  jobs[0].io.onStdin(a)
  invoke(IPC.runnerCancel)
  expect(invoke(IPC.runnerStdin, 'late')).toBe(false)
  const second = start()
  expect(invoke(IPC.runnerStdin, 'B')).toBe(true)
  jobs[0].io.onStdin(null)
  jobs[0].finish()
  await first
  await vi.waitFor(() => expect(jobs).toHaveLength(2))
  const b = { write: vi.fn(), end: vi.fn() }
  jobs[1].io.onStdin(b)
  expect(a.write).not.toHaveBeenCalled()
  expect(b.write).toHaveBeenCalledWith('B')
  jobs[1].finish()
  await second
})

it('dispose aborts a request still awaiting environment detection', async () => {
  runnerFeature.register({ readConfig: () => ({ envCache: {} }) } as any)
  const count = jobs.length
  const result = handlers.get(IPC.runnerRun)!({}, { lang: 'python', code: '' })
  runnerFeature.dispose?.()
  await Promise.resolve()
  await Promise.resolve()
  expect(jobs.length).toBe(count)
  expect(await result).toMatchObject({ canceled: true })
})
