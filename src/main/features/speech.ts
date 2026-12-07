import { spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import type { MainFeature } from '../context'
import { handle } from '../ipc'
import { IPC } from '../../shared/ipc-channels'

/**
 * 生词闪卡朗读（docs/41 §2）。
 *
 * 【为什么不在渲染层用 speechSynthesis】Electron 在 Windows 上 getVoices() 一直是空的（实测，voiceschanged 后也空），
 * 所以桌面端改由主进程起一个常驻的 Windows PowerShell，用系统自带的 System.Speech（SAPI）朗读：
 * 不加依赖、断网可用。手机端浏览器有自己的语音，不走这里。
 *
 * 文本只经 stdin 一行一行送进去（是数据不是代码），脚本本身用 -EncodedCommand 传，没有拼接命令行。
 * 没有英文语音（例如只装了中文语音的系统）→ hasEnglish 为 false，界面不显示朗读按钮。
 */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'en*' } | Select-Object -First 1
if (-not $v) { [Console]::Out.WriteLine('NOVOICE'); exit }
$s.SelectVoice($v.VoiceInfo.Name)
$s.Rate = -1
[Console]::Out.WriteLine('READY')
while (($line = [Console]::In.ReadLine()) -ne $null) {
  $s.SpeakAsyncCancelAll()
  if ($line.Trim()) { [void]$s.SpeakAsync($line) }
}
`

let proc: ChildProcess | null = null
let ready: Promise<boolean> | null = null
let noVoice = false

function powershellExe(): string {
  // 绝对路径：不让 PATH 上同名程序顶替（同 runner/native.ts 找 where.exe 的理由）
  return join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

function start(): Promise<boolean> {
  if (process.platform !== 'win32' || noVoice) return Promise.resolve(false)
  if (ready) return ready
  let child: ChildProcess
  try {
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64')
    child = spawn(powershellExe(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    })
  } catch {
    return Promise.resolve(false)
  }
  proc = child
  ready = new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (ok: boolean, permanent = false): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (proc !== child) { resolve(false); return }
      if (!ok) {
        proc = null
        if (permanent) noVoice = true
        ready = null
        child.kill()
      }
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), 15000)
    // spawn 失败走 error 事件；不挂监听主进程会崩（docs/12 M5-03 同一个坑）
    child.on('error', () => finish(false))
    child.stdin?.on('error', () => { /* 进程已退出时写入会 EPIPE，忽略 */ })
    child.on('exit', () => {
      if (proc === child) { proc = null; ready = null }
      finish(false)
    })
    let greeting = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      if (settled) return
      greeting += chunk
      if (greeting.trim() === 'READY') finish(true)
      else if (greeting.trim() === 'NOVOICE') finish(false, true)
    })
  })
  return ready
}

function send(line: string): void {
  if (proc?.stdin?.writable) proc.stdin.write(line + '\n')
}

export const speechFeature: MainFeature = {
  name: 'speech',
  register() {
    handle(IPC.speechHasEnglish, () => start())
    handle(IPC.speechSpeak, async (_e, text: unknown) => {
      if (typeof text !== 'string') throw new Error('invalid speech payload')
      const clean = text.replace(/[\r\n]+/g, ' ').trim().slice(0, 400)
      if (clean && (await start())) send(clean)
    })
    handle(IPC.speechStop, () => send(''))
  },
  dispose() {
    const child = proc
    proc = null
    ready = null
    child?.kill()
  }
}
