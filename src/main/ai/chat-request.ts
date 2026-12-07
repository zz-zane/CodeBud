/** 单个附件最多送这么多字（docs/44 §1：约 6 万字），一次合计约 12 万字 */
export const MAX_ATTACHMENT_TEXT = 60_000
const MAX_TOTAL_TEXT = 120_000
/** 图片 base64 上限（约 5MB 原图） */
const MAX_IMAGE_BASE64 = 7 * 1024 * 1024
function matchesImageHeader(mime: unknown, data: string): boolean {
  const head = Buffer.from(data.slice(0, 16), 'base64')
  switch (mime) {
    case 'image/png': return head.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    case 'image/jpeg': return head.subarray(0, 3).toString('hex') === 'ffd8ff'
    case 'image/gif': return /^GIF8[79]a/.test(head.toString('latin1'))
    case 'image/webp': return head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP'
    default: return false
  }
}

function validImage(image: unknown): boolean {
  if (image === undefined) return true
  if (!image || typeof image !== 'object' || Array.isArray(image)) return false
  const { mime, data } = image as Record<string, unknown>
  return Object.keys(image).every((key) => key === 'mime' || key === 'data') &&
    typeof data === 'string' && data.length > 0 && data.length <= MAX_IMAGE_BASE64 && data.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(data) && matchesImageHeader(mime, data)
}

export function validChatExtras(effort: unknown, attachments: unknown): boolean {
  if (effort !== undefined && !['low', 'medium', 'high', 'xhigh'].includes(effort as string)) return false
  if (attachments === undefined) return true
  if (!Array.isArray(attachments) || attachments.length > 6) return false
  let total = 0
  return [...attachments].every((value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const file = value as Record<string, unknown>
    if (typeof file.textContent === 'string') total += file.textContent.length
    return Object.keys(file).every((key) => ['id', 'name', 'size', 'kind', 'textContent', 'image'].includes(key)) &&
      typeof file.id === 'string' && file.id.length > 0 && file.id.length <= 100 &&
      typeof file.name === 'string' && file.name.length > 0 && file.name.length <= 255 && !/[\\/\x00-\x1f\x7f]/.test(file.name) &&
      typeof file.size === 'number' && Number.isSafeInteger(file.size) && file.size >= 0 &&
      (file.kind === 'image' || file.kind === 'file') &&
      (file.textContent === undefined || (typeof file.textContent === 'string' && file.textContent.length <= MAX_ATTACHMENT_TEXT + 100)) &&
      (file.image === undefined || file.kind === 'image') && validImage(file.image) &&
      total <= MAX_TOTAL_TEXT + 600
  })
}
