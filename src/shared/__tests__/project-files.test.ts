import { describe, expect, it } from 'vitest'
import { checkFileName, companionFiles, entryFileOf, fileNameOf, fileTemplate, hasMain, isSafeFileName } from '../project-files'

describe('练习场多文件纯逻辑（docs/43 J8、docs/45）', () => {
  it('文件名检查', () => {
    expect(checkFileName('java', 'Teacher', ['Main.java'])).toBeNull()
    expect(checkFileName('java', 'Teacher.java', ['Main.java'])).toBeNull()
    expect(checkFileName('java', '', ['Main.java'])).toBe('empty')
    expect(checkFileName('java', '2Bad', ['Main.java'])).toBe('invalid')
    expect(checkFileName('java', 'class', ['Main.java'])).toBe('keyword')
    expect(checkFileName('java', 'main', ['Main.java'])).toBe('duplicate')
    expect(checkFileName('java', 'Main', ['Main.java'], 'Main.java')).toBeNull()
    expect(checkFileName('c', 'util.h', ['main.c', 'util.c'])).toBeNull()
    expect(checkFileName('c', 'util', ['main.c', 'util.c'])).toBe('duplicate')
    expect(checkFileName('c', 'a.txt', [])).toBe('invalid')
    expect(checkFileName('c', 'aux', [])).toBe('invalid')
    expect(checkFileName('python', 'class', [])).toBe('keyword')
    expect(fileNameOf('c', 'util')).toBe('util.c')
    expect(fileNameOf('cpp', ' Shape.hpp ')).toBe('Shape.hpp')
  })
  it('文件名安全：只许本语言的扩展名，不许路径', () => {
    expect(isSafeFileName('java', 'Student.java')).toBe(true)
    expect(isSafeFileName('c', 'util.h')).toBe(true)
    for (const bad of ['../x.c', 'a b.c', 'x', 'x.py', 'a\\b.c', 'miai-io.c']) expect(isSafeFileName('c', bad), bad).toBe(false)
  })
  it('main 识别', () => {
    expect(hasMain('java', 'public class A { public static void main(String[] args) {} }')).toBe(true)
    expect(hasMain('java', 'class A { static void main(String args[]) {} }')).toBe(true)
    expect(hasMain('java', 'class A { // public static void main(String[] a)\n }')).toBe(false)
    for (const c of ['int main(void) {}', 'int main()\n{', 'int main(int argc, char *argv[]) {', 'auto main() -> int {', 'main() {']) expect(hasMain('cpp', c), c).toBe(true)
    for (const c of ['int main(void);', '// int main() {}\nint f() {}', 'int domain(int x) {}', 'void f() { puts("int main() {"); }']) expect(hasMain('c', c), c).toBe(false)
    expect(hasMain('c', 'char *u = "http://a"; int main(void) {}')).toBe(true)
  })
  it('入口：Java / C 当前文件没 main 就找第一个有的；C 的另一个 main 不一起编译', () => {
    const java = [{ name: 'Student.java', code: 'class Student {}' }, { name: 'Main.java', code: 'public class Main { public static void main(String[] a) {} }' }]
    expect(entryFileOf('java', java, 'Student.java')?.name).toBe('Main.java')
    expect(entryFileOf('java', [java[0]], 'Student.java')).toBeNull()
    const c = [{ name: 'main.c', code: 'int main() { }' }, { name: 'b.c', code: 'int main() { }' }, { name: 'util.c', code: 'int f() { }' }, { name: 'util.h', code: 'int f();' }]
    const entry = entryFileOf('c', c, 'b.c')!
    expect(entry.name).toBe('b.c')
    expect(companionFiles('c', c, entry).map((f) => f.name)).toEqual(['util.c', 'util.h'])
  })
  it('Python 入口：独立脚本跑自己；被 import 的模块顺着往上找；互相 import 不死循环', () => {
    const files = [
      { name: 'main.py', code: 'import os, mid' },
      { name: 'mid.py', code: 'from helper import f' },
      { name: 'helper.py', code: 'def f(): pass' },
      { name: 'other.py', code: 'print(1)' }
    ]
    expect(entryFileOf('python', files, 'helper.py')?.name).toBe('main.py')
    expect(entryFileOf('python', files, 'other.py')?.name).toBe('other.py')
    expect(entryFileOf('python', [{ name: 'a.py', code: 'import b' }, { name: 'b.py', code: 'import a' }], 'a.py')).not.toBeNull()
    expect(entryFileOf('python', [files[0], { name: 'mid.py', code: "if __name__ == '__main__':\n    pass" }], 'mid.py')?.name).toBe('mid.py')
  })
  it('骨架', () => {
    expect(fileTemplate('java', 'A.java')).toBe('public class A {\n\n}\n')
    expect(fileTemplate('c', 'util.h')).toBe('#ifndef UTIL_H\n#define UTIL_H\n\n#endif\n')
    expect(fileTemplate('python', 'a.py')).toBe('')
  })
})
