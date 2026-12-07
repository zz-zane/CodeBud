/**
 * 诊断卡（lib/run-diagnosis.ts）
 *
 * 【这个文件在守什么】
 * 「代码题答错之后说一句人话」这件事，坏法全是静默的：
 *   · 该说的时候不说 —— 就是主人 2026-09-22 报的那个洞（屏幕上只剩「下一题」）
 *   · 不该说的时候乱说 —— 学员还没交卷，界面先替他判了错
 *   · **指错行** —— 比重说还坏：他照着第 3 行改半天，错在第 7 行
 * 三种都不会抛错、不会在日志里留痕、界面看起来也完全正常。
 * 它们只能靠这里钉住。
 *
 * 【为什么把行号那些用例写得这么啰嗦】
 * `firstErrorLine()` 的正则是在**真产物的格式**上写的（四门语言的编译器
 * 各说各话）。这里逐门语言抄了一段真格式的报错进去，而不是自己编一段
 * "差不多"的 —— 编的那种只能证明正则和我的想象一致。
 */
import { describe, expect, it } from 'vitest'
import {
  clipForCard,
  DIAG_TEXT_MAX,
  diagnosisOf,
  failKindOf,
  firstErrorLine,
  errorMarksOf
} from '../run-diagnosis'
import type { DiagnosisInput } from '../run-diagnosis'
import type { RunResult } from '../../../../shared/types'

/** 造一个结果，只写这个文件在意的字段（其余给"正常"值） */
function res(over: Partial<RunResult>): RunResult {
  return {
    ok: false,
    phase: 'compile',
    stdout: '',
    stderr: '',
    exitCode: 1,
    timedOut: false,
    truncated: false,
    durationMs: 10,
    ...over
  }
}

/** 造一份诊断输入，只写用例在意的字段 */
function input(over: Partial<DiagnosisInput>): DiagnosisInput {
  return {
    result: null,
    running: false,
    submitted: false,
    wrong: false,
    expectedOutput: '3',
    ...over
  }
}

describe('failKindOf：这次是怎么没跑通的', () => {
  it('成功和"还没跑"都是 `null`（**不是**失败）', () => {
    expect(failKindOf(null)).toBeNull()
    expect(failKindOf(res({ ok: true, phase: 'run', exitCode: 0 }))).toBeNull()
  })

  it('编译期失败 → `compile`；运行期失败 → `run`', () => {
    expect(failKindOf(res({ phase: 'compile' }))).toBe('compile')
    expect(failKindOf(res({ phase: 'run', exitCode: 139 }))).toBe('run')
  })

  it('**超时优先于阶段** —— 卡在编译里的超时不能说成"编译报错"', () => {
    // 真实的超时结果里 `phase` 就是 `compile`（编译器跑太久被掐断）。
    // 先认 `phase` 的话，学员会收到「看看第 N 行的报错」，
    // 而那段报错里一行 error 都没有 —— 因为代码只是在死循环。
    expect(failKindOf(res({ phase: 'compile', timedOut: true }))).toBe('timeout')
    expect(failKindOf(res({ phase: 'run', timedOut: true }))).toBe('timeout')
  })

  it('**环境问题排最前面** —— 编译器没装不能说成"你代码写错了"', () => {
    // 环境缺失时 `ok` 是 false、`phase` 也可能是 `compile`，
    // 但屏幕上那段代码**完全正确**。并进 `compile` 的话，
    // 一个没装 gcc 的人会收到「喵！代码没跑起来，看看第 7 行的报错喵～」。
    expect(failKindOf(res({ envIssue: true }))).toBe('env')
    expect(failKindOf(res({ envIssue: true, timedOut: true }))).toBe('env')
  })
})

describe('firstErrorLine：报错里第一个该看的行号', () => {
  it('C / C++（gcc）：`文件:行:列: error:`', () => {
    const stderr = [
      'main.c: In function \'main\':',
      "main.c:7:5: error: 'retrun' undeclared (first use in this function)",
      '    7 |     retrun 0;',
      '      |     ^~~~~~'
    ].join('\n')
    expect(firstErrorLine(stderr)).toBe(7)
  })

  it('Java（javac）：`文件:行: error:`', () => {
    const stderr = [
      'Main.java:7: error: \';\' expected',
      '    System.out.println("喵")',
      '                        ^',
      '1 error'
    ].join('\n')
    expect(firstErrorLine(stderr)).toBe(7)
  })

  it('C#：`文件(行,列): error`', () => {
    const stderr = [
      'Program.cs(7,23): error CS1002: ; expected',
      '',
      'Build FAILED.'
    ].join('\n')
    expect(firstErrorLine(stderr)).toBe(7)
  })

  it('Python（traceback）：取**最后一条** `File` —— 那是真正炸掉的那一行', () => {
    const stderr = [
      'Traceback (most recent call last):',
      '  File "main.py", line 12, in <module>',
      '    go()',
      '  File "main.py", line 7, in go',
      '    return 1 / 0',
      'ZeroDivisionError: division by zero'
    ].join('\n')
    // 取第一条（12）就会指到调用链上游 —— 学员去改一个完全无辜的函数
    expect(firstErrorLine(stderr)).toBe(7)
  })

  it('**C 取最靠前的那条**（按"出现位置"，不是按 pattern 的书写顺序）', () => {
    const stderr = [
      'main.c:3:1: error: unknown type name \'nt\'',
      'main.c:9:5: error: expected \';\' before \'}\' token',
      'main.c:14:3: error: too few arguments to function \'printf\''
    ].join('\n')
    // gcc 按源码顺序报错，第一条是最该先修的；后面的常常是它的连锁反应
    expect(firstErrorLine(stderr)).toBe(3)
  })

  it('认不出来 → `null`（**不是** 0，也不是 1）', () => {
    expect(firstErrorLine('')).toBeNull()
    // 链接错误：到处是 `:数字:`，但没有一处是"行号"
    expect(
      firstErrorLine(
        'C:\\Users\\x\\7\\main.c: undefined reference to `go\'\ncollect2.exe: error: ld returned 1 exit status'
      )
    ).toBeNull()
    // Python 的 ImportError 只有 traceback 头、没有可指的行
    expect(firstErrorLine("ModuleNotFoundError: No module named 'PIL'")).toBeNull()
  })

  it('**不拿"第一个 `:数字:`"凑数** —— 段落偏移、路径里的数字不算行号', () => {
    // `(.text+0x1a)` 这种如果被当成行号，界面会理直气壮地指着一行说"这儿错了"
    expect(firstErrorLine('/usr/bin/ld: (.text+0x1a4): undefined reference')).toBeNull()
    // 开了 `-Wall` 但代码没错时，stderr 里只有 warning。它们**长得和 error 一样**
    // （同样带 `:行:列:`），拿它当行号就会给一条**根本没出错**的代码指错行。
    const onlyWarnings = [
      "main.c:4:9: warning: unused variable 'x' [-Wunused-variable]",
      "main.c:7:9: warning: unused variable 'y' [-Wunused-variable]"
    ].join('\n')
    expect(firstErrorLine(onlyWarnings)).toBeNull()
  })

  it('**Python 认出来了就不再看 C/Java 的那几条**（同一段正文会被多条命中）', () => {
    // traceback 里夹着一行看起来像 gcc 的文本（比如打印出来的报错串）
    const stderr = [
      'Traceback (most recent call last):',
      '  File "main.py", line 5, in <module>',
      '    print("main.c:99:1: error: 这是字符串里的字")',
      'NameError: name \'x\' is not defined'
    ].join('\n')
    expect(firstErrorLine(stderr)).toBe(5)
  })
})

describe('clipForCard：裁到卡片放得下', () => {
  it('短文本原样返回', () => {
    expect(clipForCard('3')).toBe('3')
  })

  it('**保留换行** —— 压成一行就把题目改了', () => {
    // 「三行 1/2/3」和「一行里三个数用空格隔开」是两道不同的题。
    // 学员照着压平的那份改，永远改不对。
    expect(clipForCard('1\n2\n3')).toBe('1\n2\n3')
    // 中间的空行也不能塌 —— 它同样是题目的一部分
    expect(clipForCard('1\n\n2')).toBe('1\n\n2')
  })

  it('**行内的空格一个不动** —— `"3"` 和 `" 3"` 是两个不同的输出', () => {
    expect(clipForCard(' 3')).toBe(' 3')
    expect(clipForCard('a  b')).toBe('a  b')
  })

  it('CRLF 归一、行尾空白和首尾空行去掉（**判分是这么比的**）', () => {
    // 这一条不是"顺手清理"，是让卡片显示的和判分**实际比过**的那份完全一致：
    // 卡片自己留一套规则的话，最坏会显示成"两份输出一模一样，却说他不对"。
    expect(clipForCard('\r\n1\r\n2\r\n')).toBe('1\n2')
    expect(clipForCard('3   \n')).toBe('3')
    expect(clipForCard('3\t')).toBe('3')
  })

  it('超长就截断，而且**让截断看得见**', () => {
    const long = 'a'.repeat(DIAG_TEXT_MAX + 50)
    const out = clipForCard(long)
    expect(out.length).toBe(DIAG_TEXT_MAX + 1)
    expect(out.endsWith('…')).toBe(true)
    // 不加省略号的话，学员看到的是一个**被悄悄改短的期望值**，
    // 照着它改还是不对，还以为是软件在骗他
    expect(clipForCard('a'.repeat(DIAG_TEXT_MAX))).toBe('a'.repeat(DIAG_TEXT_MAX))
  })

  it('**截断之后还看得见的部分，和判分比的那份逐字一致**', () => {
    /*
     * 这是上面那条"转调 normalizeRunOutput"的真正理由，写成断言才守得住：
     * 两份字符串**在裁剪之后仍有差别**，正对应着判分认为它们**不相等**。
     * 反过来的坏情况是：判分说不相等、卡片却显示成一样的 ——
     * 那学员会盯着两张一模一样的输出发呆。
     */
    const expected = '1\n2\n3\n'
    const actual = '1\n2\n4\n'
    expect(clipForCard(expected)).not.toBe(clipForCard(actual))
  })
})

describe('diagnosisOf：什么时候该说话、说哪一句', () => {
  it('**正在跑 → 什么都不说**（手上那份结果已经是上一版代码的了）', () => {
    const r = res({ phase: 'compile', stderr: 'main.c:7:5: error: boom' })
    expect(diagnosisOf(input({ result: r, running: true }))).toBeNull()
  })

  it('还没跑过 → 什么都不说', () => {
    expect(diagnosisOf(input({ result: null }))).toBeNull()
  })

  it('**编译失败 → 说，而且指到行**（这才是他第一次能拿到反馈的时刻）', () => {
    // 真跑题型在编译失败时 `canSubmit` 是假的（见 stores/quiz.ts），
    // 他连交都交不上去 —— 所以这个诊断只能在「跑跑看」之后给。
    const r = res({ phase: 'compile', stderr: 'main.c:7:5: error: boom' })
    expect(diagnosisOf(input({ result: r }))).toEqual({
      kind: 'fail',
      failKind: 'compile',
      line: 7,
      expected: '',
      actual: ''
    })
  })

  it('编译失败但认不出行号 → 还是说，`line` 给 `null`（文案另有一套说法）', () => {
    const r = res({ phase: 'compile', stderr: 'collect2.exe: error: ld returned 1 exit status' })
    const d = diagnosisOf(input({ result: r }))
    expect(d?.kind).toBe('fail')
    expect(d?.line).toBeNull()
  })

  it('跑一半崩了 / 超时 → 都算 `fail`（各自的 `failKind` 分开）', () => {
    expect(diagnosisOf(input({ result: res({ phase: 'run', exitCode: 139 }) }))?.failKind).toBe(
      'run'
    )
    expect(diagnosisOf(input({ result: res({ phase: 'run', timedOut: true }) }))?.failKind).toBe(
      'timeout'
    )
  })

  it('**环境问题 → 一句话都不说**（指着一段正确的代码说它有问题，比不说还坏）', () => {
    // `message` 已经在引导他去设置页装编译器了。再盖一张"代码没跑起来"，
    // 等于告诉他"你的第 7 行错了" —— 而屏幕上的第 7 行完全正确。
    const r = res({ phase: 'compile', envIssue: true, message: '没找到 gcc 喵' })
    expect(diagnosisOf(input({ result: r }))).toBeNull()
  })

  it('**跑通了、还没交 → 什么都不说**（判分是提交才发生的事）', () => {
    const r = res({ ok: true, phase: 'run', exitCode: 0, stdout: '5\n' })
    expect(diagnosisOf(input({ result: r, submitted: false }))).toBeNull()
    // 交是交了、但判的是对的
    expect(diagnosisOf(input({ result: r, submitted: true, wrong: false }))).toBeNull()
  })

  it('**跑通了、交了、判错了 → 说，并给出「期望 / 得到」**', () => {
    const r = res({ ok: true, phase: 'run', exitCode: 0, stdout: '5\n' })
    expect(
      diagnosisOf(input({ result: r, submitted: true, wrong: true, expectedOutput: '3' }))
    ).toEqual({
      kind: 'output',
      failKind: null,
      line: null,
      expected: '3',
      // 末尾那个换行不算数（判分也是这么比的），所以显示成 `'5'`
      actual: '5'
    })
  })

  it('「期望 / 得到」都要过裁剪（多行不压平、超长带省略号）', () => {
    const r = res({ ok: true, phase: 'run', exitCode: 0, stdout: '1\n2\n3\n4\n' })
    const d = diagnosisOf(
      input({ result: r, submitted: true, wrong: true, expectedOutput: '1\n2\n3\n' })
    )
    expect(d?.expected).toBe('1\n2\n3')
    expect(d?.actual).toBe('1\n2\n3\n4')
  })

  it('**失败优先于"输出不对"** —— 一份结果不能同时说两句', () => {
    // 编译失败的结果里 stdout 是空的，`expected` 是 `3`，看起来也"不对"。
    // 两档都判的话，卡片上会同时出现「没跑起来」和「期望 3 得到 空」——
    // 后者会让他以为代码跑过了。
    const r = res({ phase: 'compile', stderr: 'main.c:7:5: error: boom' })
    const d = diagnosisOf(input({ result: r, submitted: true, wrong: true, expectedOutput: '3' }))
    expect(d?.kind).toBe('fail')
    expect(d?.expected).toBe('')
    expect(d?.actual).toBe('')
  })
})

describe('errorMarksOf：编辑器报错标记（docs/43 J2）', () => {
  it('javac：多处报错、列来自 ^、symbol 并进摘要', () => {
    const err = [
      'Main.java:25: error: cannot find symbol',
      '        bubbleSort(data);',
      '        ^',
      '  symbol:   method bubbleSort(int[])',
      '  location: class Main',
      'Main.java:30: error: \';\' expected',
      '        int x = 1',
      '                 ^',
      '2 errors'
    ].join('\n')
    expect(errorMarksOf('java', 'compile', err)).toEqual([
      { file: 'Main.java', line: 25, col: 9, message: 'cannot find symbol：method bubbleSort(int[])' },
      { file: 'Main.java', line: 30, col: 18, message: "';' expected" }
    ])
  })
  it('Java 运行时异常：跳过 JDK 帧，取用户代码那一行', () => {
    const err = [
      'Exception in thread "main" java.lang.NumberFormatException: For input string: "abc"',
      '\tat java.base/java.lang.NumberFormatException.forInputString(NumberFormatException.java:67)',
      '\tat java.base/java.lang.Integer.parseInt(Integer.java:661)',
      '\tat Main.main(Main.java:7)'
    ].join('\n')
    expect(errorMarksOf('java', 'run', err)).toEqual([{ file: 'Main.java', line: 7, message: 'NumberFormatException: For input string: "abc"' }])
  })
  it('认不出就空；其他语言沿用 firstErrorLine', () => {
    expect(errorMarksOf('java', 'run', 'Killed')).toEqual([])
    expect(errorMarksOf('csharp', 'compile', 'Program.cs(7,5): error CS1002: ; expected')).toEqual([{ line: 7 }])
  })
  it('GCC 16：用户头文件、多个错误、Tab 展开不能反推，忽略 note / warning', () => {
    const err = [
      "In file included from main.c:1:",
      "util.h:1:21: error: 'missing' undeclared here (not in a function)",
      "    1 | static int answer = missing;",
      "      |                     ^~~~~~~",
      "main.c: In function 'main':",
      "main.c:3:36: error: '\\U0000672a\\U000077e5' undeclared (first use in this function)",
      "    3 |         const char *名字 = \"中文\"; 未知 = 1;",
      "      |                                    ^~~~",
      "main.c:3:36: note: each undeclared identifier is reported only once for each function it appears in",
      "main.c:4:10: error: 'another' undeclared (first use in this function)",
      "    4 |   return another;",
      "      |          ^~~~~~~",
      "main.c:3:21: warning: unused variable '\\U0000540d\\U00005b57' [-Wunused-variable]",
      "    3 |         const char *名字 = \"中文\"; 未知 = 1;",
      "      |                     ^~~~",
      "util.h: At top level:",
      "util.h:1:12: warning: 'answer' defined but not used [-Wunused-variable]",
      "    1 | static int answer = missing;",
      "      |            ^~~~~~"
    ].join("\n")
    expect(errorMarksOf('c', 'compile', err)).toEqual([
      { file: 'util.h', line: 1, col: 21, message: "'missing' undeclared here (not in a function)" },
      { file: 'main.c', line: 3, message: "'\\U0000672a\\U000077e5' undeclared (first use in this function)" },
      { file: 'main.c', line: 4, col: 10, message: "'another' undeclared (first use in this function)" }
    ])
  })
  it('G++ 16：CJK 显示列 23 换算为编辑器列 19，并保留头文件位置', () => {
    const err = [
      "In file included from main.cpp:1:",
      "util.hpp: In function 'int read()':",
      "util.hpp:1:28: error: 'missing' was not declared in this scope",
      "    1 | inline int read() { return missing; }",
      "      |                            ^~~~~~~",
      "main.cpp: In function 'int main()':",
      "main.cpp:3:23: error: '\\U0000672a\\U000077e5' was not declared in this scope",
      "    3 |   auto 名字 = \"中文\"; 未知();",
      "      |                       ^~~~",
      "main.cpp:4:10: error: 'another' was not declared in this scope",
      "    4 |   return another;",
      "      |          ^~~~~~~"
    ].join("\n")
    expect(errorMarksOf('cpp', 'compile', err)).toEqual([
      { file: 'util.hpp', line: 1, col: 28, message: "'missing' was not declared in this scope" },
      { file: 'main.cpp', line: 3, col: 19, message: "'\\U0000672a\\U000077e5' was not declared in this scope" },
      { file: 'main.cpp', line: 4, col: 10, message: "'another' was not declared in this scope" }
    ])
  })
  it('GCC 16：有行号槽时，显示列 30 和显式字节列 34 都指向编辑器列 26', () => {
    const display = [
      "main.c: In function 'main':",
      "main.c:2:30: error: '\\U0000672a\\U000077e5' undeclared (first use in this function)",
      "    2 |   const char *名字 = \"中文\"; 未知 = 1;",
      "      |                              ^~~~",
      "main.c:2:30: note: each undeclared identifier is reported only once for each function it appears in"
    ].join("\n")
    const byte = [
      "main.c: In function 'main':",
      "main.c:2:34: error: '\\U0000672a\\U000077e5' undeclared (first use in this function)",
      "    2 |   const char *名字 = \"中文\"; 未知 = 1;",
      "      |                              ^~~~",
      "main.c:2:34: note: each undeclared identifier is reported only once for each function it appears in"
    ].join("\n")
    for (const err of [display, byte]) expect(errorMarksOf('c', 'compile', err)[0]).toMatchObject({ file: 'main.c', line: 2, col: 26 })
  })
  it('GCC 16：忽略绝对系统头文件，同一文件同一行只标第一处', () => {
    const err = [
      "In file included from main.c:1:",
      "D:/toolchain data/include/system-header.h:1:23: error: 'system_missing' undeclared here (not in a function)",
      "    1 | static int built_in = system_missing;",
      "      |                       ^~~~~~~~~~~~~~",
      "main.c: In function 'main':",
      "main.c:2:25: error: 'one' undeclared (first use in this function)",
      "    2 | int main(void) { return one + two; }",
      "      |                         ^~~",
      "main.c:2:25: note: each undeclared identifier is reported only once for each function it appears in",
      "main.c:2:31: error: 'two' undeclared (first use in this function)",
      "    2 | int main(void) { return one + two; }",
      "      |                               ^~~",
      "D:/toolchain data/include/system-header.h: At top level:",
      "D:/toolchain data/include/system-header.h:1:12: warning: 'built_in' defined but not used [-Wunused-variable]",
      "    1 | static int built_in = system_missing;",
      "      |            ^~~~~~~~"
    ].join("\n")
    expect(errorMarksOf('c', 'compile', err)).toEqual([
      { file: 'main.c', line: 2, col: 25, message: "'one' undeclared (first use in this function)" }
    ])
  })
  it('GCC 16：有源码位置的 fatal error 可标，链接和单独警告不标', () => {
    const fatal = [
      "main.c:1:10: fatal error: missing.h: No such file or directory",
      "    1 | #include \"missing.h\"",
      "      |          ^~~~~~~~~~~",
      "compilation terminated."
    ].join("\n")
    expect(errorMarksOf('c', 'compile', fatal)).toEqual([
      { file: 'main.c', line: 1, col: 10, message: 'missing.h: No such file or directory' }
    ])
    const warning = [
      "main.c: In function 'main':",
      "main.c:1:22: warning: unused variable 'unused' [-Wunused-variable]"
    ].join("\n")
    const linking = [
      "D:/tools/toolchains/w64devkit/bin/ld.exe: D:\\qa\\temporary.o:main.c:(.text+0xe): undefined reference to `missing'",
      "collect2.exe: error: ld returned 1 exit status"
    ].join("\n")
    expect(errorMarksOf('c', 'compile', warning)).toEqual([])
    expect(errorMarksOf('c', 'compile', linking)).toEqual([])
    const capped = Array.from({ length: 11 }, (_, i) => fatal.split('\n')[0].replace(':1:', ':' + (i + 1) + ':')).join('\r\n')
    expect(errorMarksOf('c', 'compile', capped).map(mark => mark.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  })
  it('Python 3.12：取最后一个用户帧并跳过标准库和 frozen 帧', () => {
    const json = [
      "Traceback (most recent call last):",
      "  File \"D:\\qa fixtures\\miai-run-ab12CD\\main.py\", line 5, in <module>",
      "  File \"D:\\qa fixtures\\miai-run-ab12CD\\helper.py\", line 4, in parse",
      "  File \"C:\\Python312\\Lib\\json\\__init__.py\", line 346, in loads",
      "  File \"C:\\Python312\\Lib\\json\\decoder.py\", line 338, in decode",
      "  File \"C:\\Python312\\Lib\\json\\decoder.py\", line 356, in raw_decode",
      "json.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)"
    ].join("\n")
    const frozen = [
      "Traceback (most recent call last):",
      "  File \"D:\\qa fixtures\\miai-run-ab12CD\\main.py\", line 2, in <module>",
      "  File \"C:\\Python312\\Lib\\importlib\\__init__.py\", line 90, in import_module",
      "  File \"<frozen importlib._bootstrap>\", line 1387, in _gcd_import",
      "  File \"<frozen importlib._bootstrap>\", line 1360, in _find_and_load",
      "  File \"<frozen importlib._bootstrap>\", line 1324, in _find_and_load_unlocked",
      "ModuleNotFoundError: No module named 'no_such_fixture'"
    ].join("\n")
    expect(errorMarksOf('python', 'run', json)).toEqual([
      { file: 'helper.py', line: 4, message: 'json.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)' }
    ])
    expect(errorMarksOf('python', 'run', frozen)).toEqual([
      { file: 'main.py', line: 2, message: "ModuleNotFoundError: No module named 'no_such_fixture'" }
    ])
    expect(errorMarksOf('python', 'run', frozen.split('\n').slice(2).join('\n'))).toEqual([])
  })
  it('Python 3.12：连锁异常只读最后一段', () => {
    const chained = [
      "Traceback (most recent call last):",
      "  File \"D:\\qa fixtures\\miai-run-ab12CD\\main.py\", line 3, in <module>",
      "  File \"D:\\qa fixtures\\miai-run-ab12CD\\helper.py\", line 2, in parse",
      "ValueError: 先前錯誤",
      "",
      "The above exception was the direct cause of the following exception:",
      "",
      "Traceback (most recent call last):",
      "  File \"D:\\qa fixtures\\miai-run-ab12CD\\main.py\", line 5, in <module>",
      "RuntimeError: 中文"
    ].join("\n")
    expect(errorMarksOf('python', 'run', chained)).toEqual([{ file: 'main.py', line: 5, message: 'RuntimeError: 中文' }])
    expect(errorMarksOf('python', 'run', chained.replace(/^  File .*line 5,.*$/m, ''))).toEqual([])
  })
  it('Python 3.12：含中文和 emoji 的首行可靠换算，缩进被裁掉时只标行', () => {
    const syntax = [
      "Traceback (most recent call last):",
      "  File \"D:\\qa fixtures\\miai-run-ab12CD\\main.py\", line 1, in <module>",
      "    import helper",
      "  File \"D:\\qa fixtures\\miai-run-ab12CD\\helper.py\", line 2",
      "    名字 = \"中文\"; if True:",
      "               ^^",
      "SyntaxError: invalid syntax"
    ].join("\n")
    const indent = [
      "  File \"D:\\qa fixtures\\miai-run-ab12CD\\main.py\", line 2",
      "    print(\"中文\")",
      "    ^^^^^",
      "IndentationError: expected an indented block after function definition on line 1"
    ].join("\n")
    const first = [
      "  File \"D:\\qa fixtures\\miai-run-ab12CD\\main.py\", line 1",
      "    名字 = \"😀\"; )",
      "              ^",
      "SyntaxError: unmatched ')'"
    ].join("\n")
    expect(errorMarksOf('python', 'run', syntax)).toEqual([{ file: 'helper.py', line: 2, message: 'SyntaxError: invalid syntax' }])
    expect(errorMarksOf('python', 'run', indent)).toEqual([{ file: 'main.py', line: 2, message: 'IndentationError: expected an indented block after function definition on line 1' }])
    expect(errorMarksOf('python', 'run', first)).toEqual([{ file: 'main.py', line: 1, col: 12, message: "SyntaxError: unmatched ')'" }])
  })
})

it('gcc 列：半角片假名占一格、全角占两格', () => {
  const at = (code: string, pad: number) => errorMarksOf('c', 'compile', `main.c:1:9: error: x\n    1 | ${code}\n      | ${' '.repeat(pad)}^`)[0].col
  expect(at('"ｱｲ" y', 5)).toBe(6)
  expect(at('"アイ" y', 7)).toBe(6)
})
