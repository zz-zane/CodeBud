import { describe, expect, it, vi } from 'vitest'
import { MAX_CODE_BYTES } from '../runner/runner'
import { MAX_PROJECT_FILES } from '../../shared/project-files'

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  ipcMain: { handle: vi.fn() },
  shell: { readShortcutLink: vi.fn() }
}))

import { parseCodePayload } from '../features/runner'

describe('parseCodePayload：多文件 IPC 入参安全校验（TASK-48）', () => {
  it('合法单文件与多文件载荷通过，且丢弃渲染层试图夹带的 exe 字段', () => {
    expect(parseCodePayload({ lang: 'c', code: 'int main(){}' })).toEqual({
      lang: 'c',
      code: 'int main(){}'
    })

    const parsed = parseCodePayload({
      lang: 'cpp',
      code: 'int main(){}',
      entry: 'main.cpp',
      files: [
        { name: 'util.hpp', code: 'int f();' },
        { name: 'util.cpp', code: 'int f(){return 1;}' }
      ],
      exe: 'C:/Windows/System32/calc.exe'
    })
    expect(parsed).toEqual({
      lang: 'cpp',
      code: 'int main(){}',
      entry: 'main.cpp',
      files: [
        { name: 'util.hpp', code: 'int f();' },
        { name: 'util.cpp', code: 'int f(){return 1;}' }
      ]
    })
    expect('exe' in parsed).toBe(false)
  })

  it('拒绝非法文件名（路径穿越、跨语言扩展名、Windows 保留名、非法入口名）', () => {
    const badInputs = [
      { lang: 'c', code: 'int main(){}', entry: '../evil.c' },
      { lang: 'c', code: 'int main(){}', entry: 'main.py' },
      { lang: 'c', code: 'int main(){}', files: [{ name: '../a.h', code: '' }] },
      { lang: 'c', code: 'int main(){}', files: [{ name: 'dir/a.c', code: '' }] },
      { lang: 'c', code: 'int main(){}', files: [{ name: 'NUL.c', code: '' }] },
      { lang: 'c', code: 'int main(){}', files: [{ name: 'helper.cpp', code: '' }] },
      { lang: 'java', code: 'class A{}', files: [{ name: 'class.java', code: '' }] },
      { lang: 'python', code: 'x=1', files: [{ name: 'def.py', code: '' }] },
      { lang: 'c', code: 'int main(){}', files: 'not-an-array' },
      { lang: 'c', code: 'int main(){}', files: [{ name: 'a.c', code: 123 }] }
    ]
    for (const input of badInputs) {
      expect(() => parseCodePayload(input), JSON.stringify(input)).toThrow('invalid code payload')
    }
  })

  it('拒绝超过 MAX_PROJECT_FILES 的文件数，以及合计超过 MAX_CODE_BYTES 的总大小', () => {
    const tooMany = Array.from({ length: MAX_PROJECT_FILES + 1 }, (_, i) => ({
      name: `f${i}.c`,
      code: ''
    }))
    expect(() => parseCodePayload({ lang: 'c', code: 'int main(){}', files: tooMany })).toThrow(
      'invalid code payload'
    )

    const half = 'a'.repeat(Math.floor(MAX_CODE_BYTES / 2) + 10)
    expect(() =>
      parseCodePayload({
        lang: 'c',
        code: half,
        files: [{ name: 'b.c', code: half }]
      })
    ).toThrow('code too large')
  })
})
