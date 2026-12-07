import { IPC } from './ipc-channels'

/**
 * 手机与电脑即时同步（docs/29「双端即时同步」）：哪些写口改的是哪一份学习数据。
 * 一端写成功后，主进程把这份数据的名字推给**另一端**（电脑写 → 推给手机；手机写 → 推给电脑和其它手机），
 * 收到的一端重读这一份。只推名字、不推内容：内容照旧走各自的读口，脱敏与校验都不用另写。
 */
export type SyncDoc = 'profile' | 'wrongbook' | 'favorites' | 'memo' | 'todos' | 'mistakes' | 'practice' | 'cet6' | 'cet4' | 'vocab' | 'study'

const WRITES: Record<SyncDoc, readonly (keyof typeof IPC)[]> = {
  profile: ['profileSave', 'checkinSubmit'],
  wrongbook: ['wrongbookRecord', 'wrongbookClear', 'wrongbookUpdate'],
  favorites: ['favoritesSave'],
  memo: ['memoSave'],
  todos: ['todosSave'],
  mistakes: ['mistakesApply', 'mistakesSort'],
  practice: ['practiceRecord'],
  cet6: ['cet6SaveRecord', 'cet6ResetRecord', 'cet6SetLastMode', 'cet6GradeSubjective'],
  cet4: ['cet4SaveRecord', 'cet4ResetRecord', 'cet4SetLastMode', 'cet4GradeSubjective'],
  vocab: ['cet6VocabAdd', 'cet6VocabUpdate', 'cet6VocabRemove', 'cet6VocabLookup', 'cet6VocabSetPrefs'],
  study: [
    'studySaveMemory', 'studyForgetMemory', 'studyUpdatePosition', 'studySaveNote', 'studyArchiveNote',
    'studyImportMaterials', 'studyGeneratePlan', 'studySetTaskStatus', 'studyConfirmPlan', 'studyDiscardPlan', 'studyEditTasks',
    // 助教一轮聊天结束时可能已写入研学笔记 / 记忆 / 任务（applyStudyActions）
    'aiChatSend'
  ]
}

export const SYNC_DOCS = Object.keys(WRITES) as SyncDoc[]

const DOC_OF_CHANNEL = new Map<string, SyncDoc>(
  (Object.entries(WRITES) as [SyncDoc, readonly (keyof typeof IPC)[]][]).flatMap(([doc, keys]) => keys.map((k) => [IPC[k], doc] as const))
)

/** 这个通道写的是哪一份同步数据；不是同步写口 → null */
export function syncDocOf(channel: string): SyncDoc | null {
  return DOC_OF_CHANNEL.get(channel) ?? null
}

export function isSyncDoc(v: unknown): v is SyncDoc {
  return typeof v === 'string' && Object.hasOwn(WRITES, v)
}
