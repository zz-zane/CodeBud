import { describe, expect, it } from 'vitest'
import { checkJavaClassName, entryFileOf, hasMainMethod, isSafeJavaFileName } from '../java-files'

describe('Java 多文件纯逻辑（docs/43 J8）', () => {
  it('类名检查', () => {
    expect(checkJavaClassName('Teacher', ['Main.java'])).toBeNull()
    expect(checkJavaClassName('Teacher.java', ['Main.java'])).toBeNull()
    expect(checkJavaClassName('', ['Main.java'])).toBe('empty')
    expect(checkJavaClassName('2Bad', ['Main.java'])).toBe('invalid')
    expect(checkJavaClassName('a-b', ['Main.java'])).toBe('invalid')
    expect(checkJavaClassName('class', ['Main.java'])).toBe('keyword')
    expect(checkJavaClassName('main', ['Main.java'])).toBe('duplicate')
    expect(checkJavaClassName('Main', ['Main.java'], 'Main.java')).toBeNull()
  })
  it('文件名安全', () => {
    expect(isSafeJavaFileName('Student.java')).toBe(true)
    expect(isSafeJavaFileName('../x.java')).toBe(false)
    expect(isSafeJavaFileName('a b.java')).toBe(false)
  })
  it('main 方法与入口', () => {
    expect(hasMainMethod('public class A { public static void main(String[] args) {} }')).toBe(true)
    expect(hasMainMethod('class A { static void main(String args[]) {} }')).toBe(true)
    expect(hasMainMethod('class A { // public static void main(String[] a)\n }')).toBe(false)
    const files = [{ name: 'Student.java', code: 'class Student {}' }, { name: 'Main.java', code: 'public class Main { public static void main(String[] a) {} }' }]
    expect(entryFileOf(files, 'Student.java')?.name).toBe('Main.java')
    expect(entryFileOf([files[0]], 'Student.java')).toBeNull()
  })
})
