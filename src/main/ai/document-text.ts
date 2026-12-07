/**
 * 把附件 / 教材文件抽成纯文字（docs/44 §1）：PDF（unpdf）、Word .docx（Node 自带 zlib 解 zip，不加依赖）、其余按 UTF-8 文本。
 * AI 聊天框附件和资料库导入共用。
 */
import { inflateRawSync } from 'node:zlib'
import { extractText, getDocumentProxy } from 'unpdf'
import { STUDY_TEXT } from '../../shared/study-copy'

/** 解压后最多这么大，防 zip 炸弹 */
const MAX_INFLATED = 64 * 1024 * 1024

export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  if (!Buffer.from(bytes.subarray(0, 1024)).includes(Buffer.from('%PDF-'))) throw new Error(STUDY_TEXT.MATERIAL_PDF_INVALID)
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { useSystemFonts: false, disableFontFace: true, stopAtErrors: true })
  const timer = setTimeout(() => { void pdf.loadingTask.destroy() }, 30_000)
  try {
    if (pdf.numPages > 1200) throw new Error(STUDY_TEXT.MATERIAL_PAGES_TOO_MANY)
    const result = await extractText(pdf)
    const pages = result.text as string[]
    if (!pages.some((page) => page.trim())) throw new Error(STUDY_TEXT.MATERIAL_OCR_REQUIRED)
    return pages.map((page, index) => STUDY_TEXT.MATERIAL_PAGE(index + 1, page)).join('\n\n')
  } finally {
    clearTimeout(timer)
    await pdf.loadingTask.destroy()
  }
}

/** 从 zip 里取出一个文件（只支持存储 / deflate 两种压缩，docx 就是这两种） */
export function zipEntry(buf: Buffer, name: string): Buffer | null {
  if (buf.length < 22) return null
  let eocd = -1
  for (let i = buf.length - 22, min = Math.max(0, buf.length - 65557); i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) return null
  const count = buf.readUInt16LE(eocd + 10)
  const central = buf.readUInt32LE(eocd + 16)
  let p = central
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null
    const method = buf.readUInt16LE(p + 10)
    const size = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const skip = nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
    if (p + 46 + skip > eocd) return null
    if (buf.toString('utf8', p + 46, p + 46 + nameLen) === name) {
      const local = buf.readUInt32LE(p + 42)
      if (local + 30 > central || buf.readUInt32LE(local) !== 0x04034b50 || buf.readUInt16LE(local + 8) !== method) return null
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
      if (start + size > central || (method === 0 && size > MAX_INFLATED)) return null
      const data = buf.subarray(start, start + size)
      if (method === 0) return Buffer.from(data)
      if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_INFLATED })
      return null
    }
    p += 46 + skip
  }
  return null
}

const XML_ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }

export function docxText(buf: Buffer): string {
  const xml = zipEntry(buf, 'word/document.xml')
  if (!xml) throw new Error(STUDY_TEXT.MATERIAL_FORMAT_UNSUPPORTED)
  return xml.toString('utf8')
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>|<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(lt|gt|quot|apos|amp|#\d+|#x[\da-fA-F]+);/g, (entity, key: string) => {
      if (!key.startsWith('#')) return XML_ENTITIES[key]
      const code = key.startsWith('#x') ? parseInt(key.slice(2), 16) : Number(key.slice(1))
      return code <= 0x10ffff ? String.fromCodePoint(code) : entity
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 按扩展名抽文字；不认识的扩展名当 UTF-8 文本试，解不出（二进制）就报格式不支持 */
export async function extractDocumentText(name: string, bytes: Uint8Array): Promise<string> {
  const ext = name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? ''
  if (ext === '.pdf') return extractPdfText(bytes)
  if (ext === '.docx') return docxText(Buffer.from(bytes))
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '')
  } catch {
    throw new Error(STUDY_TEXT.MATERIAL_FORMAT_UNSUPPORTED)
  }
  if (text.includes('\0')) throw new Error(STUDY_TEXT.MATERIAL_FORMAT_UNSUPPORTED)
  return text
}
