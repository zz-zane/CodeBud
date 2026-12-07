import type { MainFeature } from '../context'
import { htmlPreviewFeature, htmlPreviewFrameGuardFeature } from './html-preview'
import { cet6Feature } from './cet6'
import { profileFeature } from './profile'
import { wrongbookFeature } from './wrongbook'
import { favoritesFeature } from './favorites'
import { memoFeature } from './memo'
import { practiceFeature } from './practice'
import { configFeature } from './config'
import { aiQuestionsFeature } from './ai-questions'
import { studyFeature } from './study'
import { aiChatFeature } from './ai-chat'
import { runnerFeature } from './runner'
import { remoteFeature } from './remote'
import { videoFeature } from './video'
import { updateFeature } from './update'
import { todosFeature } from './todos'
import { mistakesFeature } from './mistakes'
import { speechFeature } from './speech'

/**
 * 功能清单 —— 顺序即注册顺序，也是 before-quit 时 dispose 的顺序。
 * 前三项是原 whenReady 开头的协议 / 请求拦截安装，相对顺序是硬约束
 * （都必须早于建窗口）。
 */
export const FEATURES: MainFeature[] = [
  htmlPreviewFeature,
  cet6Feature,
  htmlPreviewFrameGuardFeature,
  profileFeature,
  wrongbookFeature,
  favoritesFeature,
  memoFeature,
  todosFeature,
  mistakesFeature,
  practiceFeature,
  configFeature,
  aiQuestionsFeature,
  studyFeature,
  aiChatFeature,
  runnerFeature,
  remoteFeature,
  videoFeature,
  updateFeature,
  speechFeature
]
