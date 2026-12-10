/**
 * 代码块复制视觉反馈控制器（D 项）：
 * - 按按钮／键各自持有 copied 与 flash 定时器（及 rAF）句柄，连点同一按钮时先清旧句柄再重开，消除竞态；
 * - 组件卸载时调用 dispose() 一次性清理全部待触发句柄。
 */
export interface CopyFeedbackController {
  /** 直接操控 DOM 类名（用于 LessonDetailView / AiPanel 的 v-html 代码块） */
  triggerDom(btn: HTMLElement, blockEl?: HTMLElement | null): void
  /** 驱动响应式状态回调（用于 CompareGrid 等 Vue 模板渲染场景） */
  triggerKey(
    key: string,
    setCopied: (active: boolean) => void,
    setFlash: (active: boolean) => void
  ): void
  /** 清理所有进行中的定时器和 rAF */
  dispose(): void
}

export function createCopyFeedback(copiedMs = 1500, flashMs = 700): CopyFeedbackController {
  const copiedTimers = new Map<unknown, ReturnType<typeof setTimeout>>()
  const flashTimers = new Map<unknown, ReturnType<typeof setTimeout>>()
  const flashRafs = new Map<unknown, number>()

  function clearFlash(target: unknown): void {
    const t = flashTimers.get(target)
    if (t !== undefined) {
      clearTimeout(t)
      flashTimers.delete(target)
    }
    const raf = flashRafs.get(target)
    if (raf !== undefined) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
      flashRafs.delete(target)
    }
  }

  function clearCopied(target: unknown): void {
    const t = copiedTimers.get(target)
    if (t !== undefined) {
      clearTimeout(t)
      copiedTimers.delete(target)
    }
  }

  function triggerDom(btn: HTMLElement, blockEl?: HTMLElement | null): void {
    clearCopied(btn)
    btn.classList.add('copied')
    copiedTimers.set(
      btn,
      setTimeout(() => {
        copiedTimers.delete(btn)
        btn.classList.remove('copied')
      }, copiedMs)
    )

    if (blockEl) {
      clearFlash(blockEl)
      blockEl.classList.remove('mi-copy-flash')
      void blockEl.offsetWidth
      blockEl.classList.add('mi-copy-flash')
      flashTimers.set(
        blockEl,
        setTimeout(() => {
          flashTimers.delete(blockEl)
          blockEl.classList.remove('mi-copy-flash')
        }, flashMs)
      )
    }
  }

  function triggerKey(
    key: string,
    setCopied: (active: boolean) => void,
    setFlash: (active: boolean) => void
  ): void {
    clearCopied(key)
    clearFlash(key)
    setCopied(true)
    copiedTimers.set(
      key,
      setTimeout(() => {
        copiedTimers.delete(key)
        setCopied(false)
      }, copiedMs)
    )

    setFlash(false)
    const startFlash = (): void => {
      flashRafs.delete(key)
      setFlash(true)
      flashTimers.set(
        key,
        setTimeout(() => {
          flashTimers.delete(key)
          setFlash(false)
        }, flashMs)
      )
    }
    if (typeof requestAnimationFrame === 'function') {
      flashRafs.set(key, requestAnimationFrame(startFlash))
    } else {
      startFlash()
    }
  }

  function dispose(): void {
    for (const t of copiedTimers.values()) clearTimeout(t)
    for (const t of flashTimers.values()) clearTimeout(t)
    if (typeof cancelAnimationFrame === 'function') {
      for (const id of flashRafs.values()) cancelAnimationFrame(id)
    }
    copiedTimers.clear()
    flashTimers.clear()
    flashRafs.clear()
  }

  return { triggerDom, triggerKey, dispose }
}
