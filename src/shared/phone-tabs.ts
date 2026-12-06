/**
 * 手机底栏（docs/41 §3）：可选入口与默认五项。key 与 renderer/lib/nav-items.ts 的 NAV_ITEMS 一致
 * （nav-items 的测试守着两边不漂）。纯数据 + 纯函数，主进程（读盘 / 迁移）和渲染层都用。
 */
export const PHONE_TAB_CHOICES = ['today', 'courses', 'practice', 'review', 'cet', 'vocab', 'study', 'ai', 'overview'] as const
export const PHONE_TAB_COUNT = 5
export const DEFAULT_PHONE_TABS: readonly string[] = ['today', 'courses', 'practice', 'review', 'ai']

/** 去掉不认识的、重复的；不是正好 5 个就回默认（底栏少一格或挤六格都不对） */
export function normalizePhoneTabs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_PHONE_TABS]
  const known = raw.filter((k): k is string => typeof k === 'string' && (PHONE_TAB_CHOICES as readonly string[]).includes(k))
  const out = [...new Set(known)]
  return out.length === PHONE_TAB_COUNT ? out : [...DEFAULT_PHONE_TABS]
}
