import { getActivePinia } from 'pinia'
import type { SyncDoc } from '../../../shared/sync-docs'
import { useProgressStore } from '../stores/progress'
import { useFavoritesStore } from '../stores/favorites'
import { useMemoStore } from '../stores/memo'
import { useQuizStore } from '../stores/quiz'
import { usePracticeStore } from '../stores/practice'
import { useTodayTodosStore } from '../stores/today-todos'
import { useMistakesStore } from '../stores/mistakes'
import { useCetStore } from '../stores/cet6'
import { useCet6VocabStore } from '../stores/cet6-vocab'
import { useStudyStore } from '../stores/study'

/** pinia 的 store id（cet6 / cet4 的 id 就是等级名） */
const STORE_ID: Record<SyncDoc, string> = {
  profile: 'progress', favorites: 'favorites', memo: 'memo', wrongbook: 'quiz', practice: 'practice',
  todos: 'today-todos', mistakes: 'mistakes', cet6: 'cet6', cet4: 'cet4', vocab: 'cet6-vocab', study: 'study'
}

/**
 * 另一端改了这份数据（手机与电脑即时同步）：重读它。
 * 还没创建过的 store 不动 —— 它以后第一次被用到时本来就会读最新的盘，这里替它建出来反而多读一次。
 * 带写协议的三份（档案 / 收藏 / 备忘）走 resolveExternal：重载后把本端还没存的改动重放上去，不丢。
 */
export function reloadSyncDoc(doc: SyncDoc): void {
  const pinia = getActivePinia()
  if (!pinia || pinia.state.value[STORE_ID[doc]] === undefined) return
  switch (doc) {
    case 'profile': useProgressStore().resolveExternal(); break
    case 'favorites': useFavoritesStore().resolveExternal(); break
    case 'memo': useMemoStore().resolveExternal(); break
    case 'wrongbook': void useQuizStore().loadWrongbook(); break
    case 'practice': void usePracticeStore().load(); break
    case 'todos': void useTodayTodosStore().load(); break
    case 'mistakes': void useMistakesStore().load(); break
    case 'cet6':
    case 'cet4': void useCetStore(doc).reloadExternal(); break
    case 'vocab': void useCet6VocabStore().load(); break
    case 'study': void useStudyStore().refreshState(); break
  }
}
