import { describe, expect, it } from 'vitest'
import { deflateRawSync } from 'node:zlib'
import { docxText, extractDocumentText, zipEntry } from '../document-text'

/** 最小 zip：每个文件 deflate 压缩，带中央目录 */
function makeZip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const nameBuf = Buffer.from(name)
    const data = deflateRawSync(Buffer.from(text))
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(nameBuf.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42)
    locals.push(local, nameBuf, data)
    centrals.push(central, nameBuf)
    offset += 30 + nameBuf.length + data.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 8); eocd.writeUInt16LE(Object.keys(files).length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd])
}

describe('附件 / 教材抽文字（docs/44 §1）', () => {
  it('docx：段落换行、制表、实体还原', () => {
    const xml = '<w:document><w:body><w:p><w:r><w:t>第一段 a &lt; b</w:t></w:r></w:p><w:p><w:r><w:t>甲</w:t><w:tab/><w:t>乙</w:t></w:r></w:p></w:body></w:document>'
    const zip = makeZip({ '[Content_Types].xml': '<x/>', 'word/document.xml': xml })
    expect(zipEntry(zip, 'word/document.xml')?.toString()).toBe(xml)
    expect(docxText(zip)).toBe('第一段 a < b\n甲\t乙')
  })
  it('decodes numeric entities once inside table cells', () => {
    const xml = '<w:tbl><w:tc><w:p>&#65;&#x1F600;</w:p></w:tc><w:tc><w:p>&amp;#66;</w:p></w:tc></w:tbl>'
    expect(docxText(makeZip({ 'word/document.xml': xml }))).toBe('A😀\n&#66;')
  })

  it('rejects a broken local header', () => {
    const zip = makeZip({ 'word/document.xml': '<w:p>text</w:p>' })
    zip.writeUInt32LE(0, 0)
    expect(() => docxText(zip)).toThrow()
  })

  it('rejects a damaged PDF with a valid signature', async () => {
    await expect(extractDocumentText('bad.pdf', Buffer.from('%PDF-1.7\n'))).rejects.toThrow()
  })

  it('不是 docx / 二进制：报格式不支持；普通文本照读', async () => {
    expect(() => docxText(makeZip({ 'a.txt': 'x' }))).toThrow()
    await expect(extractDocumentText('a.bin', new Uint8Array([0xff, 0xfe, 0x00, 0x81]))).rejects.toThrow()
    await expect(extractDocumentText('Main.java', new TextEncoder().encode('﻿class Main {}'))).resolves.toBe('class Main {}')
  })
})
