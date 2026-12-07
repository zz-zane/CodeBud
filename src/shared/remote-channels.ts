/**
 * 手机连接的通道白名单（docs/29 §2-4）。**默认拒绝**：不在 `REMOTE_ALLOWED_KEYS` 里的通道，
 * 远程调用一律 403。新增 IPC 通道时 `remote-channels.test.ts` 会红，逼着在这里做一次有意识的决定：
 * 进白名单（手机可用）或进 `REMOTE_DENIED_KEYS`（仅电脑端）。
 *
 * 写成 `IPC` 的 key 列表而不是通道字符串：key 拼错编译不过，通道改名白名单自动跟着走。
 * 纯数据 + 纯函数，不 import 任何 Node / Electron 模块（渲染层也能安全 import）。
 */
import { IPC } from './ipc-channels'

type IpcKey = keyof typeof IPC

/** 手机可调用：学习 + AI 相关。`aiChatStream` / `configExternal` 是主进程推给设备的通道（只经事件流下发，没有 handler） */
export const REMOTE_ALLOWED_KEYS = [
  'profileGet', 'profileSave',
  'wrongbookGet', 'wrongbookRecord', 'wrongbookClear', 'wrongbookUpdate',
  'favoritesGet', 'favoritesSave',
  'memoGet', 'memoSave',
  'todosGet', 'todosSave',
  'mistakesGet',
  'cet6GetState', 'cet6SaveRecord', 'cet6ResetRecord', 'cet6SetLastMode',
  'cet4GetState', 'cet4SaveRecord', 'cet4ResetRecord', 'cet4SetLastMode',
  'cet6VocabList', 'cet6VocabAdd', 'cet6VocabUpdate', 'cet6VocabRemove', 'cet6VocabLookup', 'cet6VocabPrefs', 'cet6VocabSetPrefs',
  'practiceRecord', 'practiceGet',
  'configGet',
  'aiGenerateQuestions',
  'checkinSubmit',
  'configExternal', 'dataChanged',
  'aiChatSend', 'aiChatStream', 'aiChatCancel', 'aiSessionsGet', 'aiSessionsSave', 'aiSessionsChanged',
  'studyGetState', 'studySaveMemory', 'studyForgetMemory', 'studyUpdatePosition',
  'studySaveNote', 'studyArchiveNote', 'studyReadMaterial', 'studyGeneratePlan',
  'studySetTaskStatus', 'studyGetUsage', 'studyCreateHtmlPreview',
  'studyConfirmPlan', 'studyDiscardPlan', 'studyEditTasks',
  'cet6GradeSubjective', 'cet4GradeSubjective',
  'videoCancel', 'videoList', 'videoDelete'
] as const satisfies readonly IpcKey[]

/**
 * 仅电脑端：会运行本机程序、弹系统对话框、写本机文件、改密钥 / 配置、探测环境、
 * 管理外部连接，或本身就是手机连接的管理口。
 */
export const REMOTE_DENIED_KEYS = [
  // 运行代码 / 本机 IDE / 导出文件 / 环境检测
  'runnerRun', 'runnerCancel', 'runnerOpenIde', 'runnerExportCode', 'runnerDetectIde',
  'exportMarkdown', 'envDetect',
  // 设置（含 API Key）与 AI 连接测试
  'configSave', 'aiTestConnection',
  // 六级音频目录选择（系统对话框）
  'cet6PickMediaRoot', 'cet4PickMediaRoot',
  // 研学：导入 / 导出（系统对话框）、外部连接（ACP，会启动本机程序）、数学计算（启动本机 Octave）
  'studyImportMaterials', 'studyExportVault', 'studySaveConnection', 'studyConnect',
  'studyAuthenticate', 'studyDisconnect', 'studySelectConnection', 'studySetModel', 'studyRemoveConnection', 'studyRunMath', 'studyDetectAgent', 'studyListModels',
  // 手机连接自身的管理口（只有电脑上的设置页能调）
  'remoteGetStatus', 'remoteSetEnabled', 'remoteSetPort', 'remoteRevokeDevice',
  'remoteRevokeAll', 'remoteRegenerateCode',
  'videoGenerate', 'videoProgress', 'videoVerifyPrompt', 'videoVerifyAnswer',
  // 自动更新为桌面端专属（docs/34 §2）：手机端不暴露检查/安装入口
  'updateGetStatus', 'updateCheck', 'updateInstall', 'updateStatus',
  // 朗读在电脑的扬声器上出声；手机用浏览器自己的语音（docs/41 §2）
  'speechHasEnglish', 'speechSpeak', 'speechStop',
  // 附件抽文字走字节流，手机端照旧在浏览器里读纯文本（docs/44 §1）
  'aiReadDocument',
  // 常犯错误只在电脑上记（手机不能运行代码），手机只看
  'mistakesApply', 'mistakesSort',
  // 互动运行跟着运行本身走：仅电脑端
  'runnerStdin', 'runnerOutput'
] as const satisfies readonly IpcKey[]

const ALLOWED_CHANNELS: ReadonlySet<string> = new Set(REMOTE_ALLOWED_KEYS.map((k) => IPC[k]))

/** 通道是否在手机白名单里（未知通道 = false） */
export function isRemoteChannelAllowed(channel: unknown): boolean {
  return typeof channel === 'string' && ALLOWED_CHANNELS.has(channel)
}

/** 来自手机连接的调用（remote/server.ts 的仿事件带 remote: true）：这类调用不得在电脑上起编译器 / Octave 等进程（docs/29） */
export function isRemoteEvent(event: unknown): boolean {
  return (event as { remote?: unknown } | null)?.remote === true
}
