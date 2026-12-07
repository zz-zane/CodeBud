import { describe, expect, it } from 'vitest'
import { CompletionContext } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import type { Transaction, TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { cpp } from '@codemirror/lang-cpp'
import { ensureSyntaxTree } from '@codemirror/language'
import {
  CPP_SNIPPET_COMPLETIONS,
  C_SNIPPET_COMPLETIONS,
  applyCinSnippet,
  applyCoutSnippet,
  applyPrintfSnippet,
  applyScanfSnippet,
  applyVectorSnippet,
  cCompletionSource,
  collectCppCompletions,
  cppCompletionSource,
  cppIncludeInsertPos,
  extractCppIdentifiers,
  inferCppVarTypes,
  needsCppHeader
} from '../cpp-completions'
import { badgeKindOf } from '../completion-shared'
import { EDITOR_IDE } from '../copy'
import { languageExtension } from '../editor-setup'

/** 轻量无 DOM 桩：驱动依赖 `{ state, dispatch }` 的 snippet apply */
function createFakeView(
  initialDoc: string,
  cursor: number,
  lang: 'c' | 'cpp'
): {
  view: EditorView
  getDoc: () => string
} {
  let state = EditorState.create({
    doc: initialDoc,
    selection: { anchor: cursor },
    extensions: [languageExtension(lang)]
  })
  const fake = {
    get state() {
      return state
    },
    dispatch(trOrSpec: Transaction | TransactionSpec) {
      if ('startState' in trOrSpec && trOrSpec.state) {
        state = trOrSpec.state
      } else {
        state = state.update(trOrSpec as TransactionSpec).state
      }
    }
  }
  return {
    view: fake as unknown as EditorView,
    getDoc: () => state.doc.toString()
  }
}

describe('docs/45 C / C++ 补全：语言严格分流', () => {
  it('C 模式提供全部 C 必需片段、关键字与标准库函数，且不含任何 C++ 专属项', () => {
    const snippetLabels = C_SNIPPET_COMPLETIONS.map((c) => c.label)
    for (const req of ['main', 'for', 'while', 'if', 'printf', 'scanf', 'struct']) {
      expect(snippetLabels, `C 缺少片段 ${req}`).toContain(req)
    }
    for (const item of C_SNIPPET_COMPLETIONS) {
      expect(item.detail).toMatch(/[\u4e00-\u9fff]/)
      expect(EDITOR_IDE.BADGE[badgeKindOf(item.type)]).toBe('片段')
    }

    const doc = 'int myTotal = 0;\npr'
    const res = collectCppCompletions(doc, doc.length, 'c')
    expect(res).not.toBeNull()
    const labels = res!.options.map((o) => o.label)

    // C 关键字 + stdio/stdlib/string/math + 当前文件标识符
    expect(labels).toEqual(
      expect.arrayContaining([
        'int', 'struct', 'sizeof', 'return', 'NULL',
        'printf', 'scanf', 'fgets', 'malloc', 'free', 'strlen', 'strcmp', 'memset', 'sqrt', 'pow',
        'myTotal'
      ])
    )
    // 绝不出现 C++ 专属项
    for (const cppOnly of [
      'cout', 'cin', 'endl', 'class', 'namespace', 'using', 'nullptr', 'auto',
      'template', 'vector', 'string', 'map', 'unordered_map', 'sort', 'std'
    ]) {
      expect(labels, `C 模式不应出现 C++ 专属项 ${cppOnly}`).not.toContain(cppOnly)
    }

    // C 模式下 std:: 与容器成员补全均不触发
    expect(collectCppCompletions('std::', 5, 'c')).toBeNull()
    const cWithVectorWord = 'vector v;\nv.'
    expect(collectCppCompletions(cWithVectorWord, cWithVectorWord.length, 'c')).toBeNull()
  })

  it('C++ 模式在 C 基础上追加 iostream / vector / string / map / algorithm 与 C++ 片段', () => {
    const snippetLabels = CPP_SNIPPET_COMPLETIONS.map((c) => c.label)
    for (const req of ['main', 'for', 'while', 'if', 'printf', 'scanf', 'struct', 'cout', 'cin', 'class', 'vector']) {
      expect(snippetLabels, `C++ 缺少片段 ${req}`).toContain(req)
    }
    for (const item of CPP_SNIPPET_COMPLETIONS) {
      expect(item.detail).toMatch(/[\u4e00-\u9fff]/)
      expect(EDITOR_IDE.BADGE[badgeKindOf(item.type)]).toBe('片段')
    }

    const doc = 'int score = 1;\nco'
    const res = collectCppCompletions(doc, doc.length, 'cpp')
    expect(res).not.toBeNull()
    const labels = res!.options.map((o) => o.label)
    expect(labels).toEqual(
      expect.arrayContaining([
        'cout', 'cin', 'endl', 'getline', 'class', 'namespace', 'nullptr', 'auto',
        'vector', 'string', 'map', 'sort', 'reverse', 'min', 'max', 'swap', 'score'
      ])
    )

    // std:: 命名空间补全
    const stdRes = collectCppCompletions('std::co', 7, 'cpp')
    expect(stdRes).not.toBeNull()
    expect(stdRes!.from).toBe(5)
    expect(stdRes!.options.map((o) => o.label)).toEqual(
      expect.arrayContaining(['cout', 'cin', 'endl', 'vector', 'string', 'map', 'sort'])
    )
  })

  it('C++ 推断 vector / string / map 变量并在 . 与 -> 后补全常用成员', () => {
    const doc = [
      '#include <vector>',
      '#include <string>',
      '#include <map>',
      'std::vector<int> nums;',
      'string title = "vector fake;";',
      'map<string, int> counts;',
      'unordered_map<int, int> cache;',
      'std::vector<int>* pNums = &nums;',
      '// vector<int> ignored;'
    ].join('\n')

    const types = inferCppVarTypes(doc)
    expect(types.get('nums')).toBe('vector')
    expect(types.get('title')).toBe('string')
    expect(types.get('counts')).toBe('map')
    expect(types.get('cache')).toBe('map')
    expect(types.get('pNums')).toBe('vector')
    expect(types.has('ignored')).toBe(false)
    expect(types.has('fake')).toBe(false)

    const labelsAt = (tail: string): string[] => {
      const full = `${doc}\n${tail}`
      const res = collectCppCompletions(full, full.length, 'cpp')
      return res ? res.options.map((o) => o.label) : []
    }

    expect(labelsAt('nums.')).toEqual(expect.arrayContaining(['push_back', 'pop_back', 'size', 'empty', 'begin', 'end']))
    expect(labelsAt('pNums->')).toEqual(expect.arrayContaining(['push_back', 'size', 'clear']))
    expect(labelsAt('title.')).toEqual(expect.arrayContaining(['length', 'size', 'substr', 'find', 'c_str']))
    expect(labelsAt('counts.')).toEqual(expect.arrayContaining(['insert', 'find', 'count', 'erase', 'size']))
    expect(labelsAt('cache.')).toEqual(expect.arrayContaining(['find', 'count', 'erase']))
  })

  it('文档标识符扫描跳过注释、字符串、#include 头文件名与正在输入的词', () => {
    const doc = [
      '#include <stdio.h>',
      'int studentAge = 20;',
      '// int hiddenCommentVar = 1;',
      'const char* msg = "hiddenStringVar";',
      'int main(void) { stu }'
    ].join('\n')

    const idents = extractCppIdentifiers(doc, 'c', 'stu')
    expect(idents).toContain('studentAge')
    expect(idents).not.toContain('stu')
    expect(idents).not.toContain('stdio')
    expect(idents).not.toContain('hiddenCommentVar')
    expect(idents).not.toContain('hiddenStringVar')
  })
})

describe('docs/45 C / C++ 补全：自动补全 #include 与注释/字符串静默', () => {
  it('printf / scanf 片段在缺 <stdio.h> 时自动插在文件头，已有或有 <cstdio> 时不重复', () => {
    const doc = 'int main(void) {\n  printf\n}'
    const from = doc.indexOf('printf')
    const { view, getDoc } = createFakeView(doc, from + 6, 'c')
    const comp = C_SNIPPET_COMPLETIONS.find((c) => c.label === 'printf')!

    applyPrintfSnippet(view, comp, from, from + 6)
    expect(getDoc().startsWith('#include <stdio.h>\n')).toBe(true)
    expect(getDoc()).toContain('printf("\\n");')

    // 已有 #include <stdio.h> 不重复插入
    const withStdio = '#include <stdio.h>\nint main(void) {\n  scanf\n}'
    const sfFrom = withStdio.indexOf('scanf')
    const { view: v2, getDoc: getDoc2 } = createFakeView(withStdio, sfFrom + 5, 'c')
    const sfComp = C_SNIPPET_COMPLETIONS.find((c) => c.label === 'scanf')!
    applyScanfSnippet(v2, sfComp, sfFrom, sfFrom + 5)
    expect((getDoc2().match(/#include <stdio\.h>/g) ?? []).length).toBe(1)

    // <cstdio> 与注释里被注释掉的 #include 判断
    expect(needsCppHeader('#include <cstdio>\nint main() {}', 'stdio.h', ['cstdio'])).toBe(false)
    expect(needsCppHeader('// #include <stdio.h>\nint main() {}', 'stdio.h', ['cstdio'])).toBe(true)
  })

  it('C++ cout / cin / vector 片段自动补全对应头文件并按已有 #include 顺序插入', () => {
    const doc = '#include <stdio.h>\nint main() {\n  cout\n}'
    expect(cppIncludeInsertPos(doc)).toBe('#include <stdio.h>\n'.length)
    const from = doc.indexOf('cout')
    const { view, getDoc } = createFakeView(doc, from + 4, 'cpp')
    const comp = CPP_SNIPPET_COMPLETIONS.find((c) => c.label === 'cout')!

    applyCoutSnippet(view, comp, from, from + 4)
    expect(getDoc().startsWith('#include <stdio.h>\n#include <iostream>\n')).toBe(true)
    expect(getDoc()).toContain('std::cout <<  << std::endl;')

    // 已有 using namespace std; 时展开无 std:: 前缀的简写，且 <bits/stdc++.h> 不重复插头
    const withUsing = '#include <bits/stdc++.h>\nusing namespace std;\nint main() {\n  cin\n  vector\n}'
    const cinFrom = withUsing.indexOf('cin')
    const { view: vCin, getDoc: getCinDoc } = createFakeView(withUsing, cinFrom + 3, 'cpp')
    applyCinSnippet(vCin, CPP_SNIPPET_COMPLETIONS.find((c) => c.label === 'cin')!, cinFrom, cinFrom + 3)
    expect(getCinDoc()).not.toContain('#include <iostream>')
    expect(getCinDoc()).toContain('cin >> ;')

    const vecDoc = 'using namespace std;\nint main() {\n  vector\n}'
    const vFrom = vecDoc.indexOf('vector')
    const { view: vVec, getDoc: getVecDoc } = createFakeView(vecDoc, vFrom + 6, 'cpp')
    applyVectorSnippet(vVec, CPP_SNIPPET_COMPLETIONS.find((c) => c.label === 'vector')!, vFrom, vFrom + 6)
    expect(getVecDoc().startsWith('#include <vector>\n')).toBe(true)
    expect(getVecDoc()).toContain('vector<int> v;')
  })

  it('C / C++ 注释与字符串内不弹出补全', () => {
    const cases: { doc: string; token: string }[] = [
      { doc: 'int main() { // printf\n}', token: 'printf' },
      { doc: 'int main() { /* cout */ }', token: 'cout' },
      { doc: 'int main() { const char* s = "printf"; }', token: 'printf' },
      { doc: 'int main() { const char* r = R"(cout)"; }', token: 'cout' }
    ]
    for (const { doc, token } of cases) {
      const pos = doc.indexOf(token) + token.length
      const s = EditorState.create({ doc, extensions: [cpp()] })
      ensureSyntaxTree(s, s.doc.length, 500)
      expect(cCompletionSource(new CompletionContext(s, pos, false)), `C: ${doc}`).toBeNull()
      expect(cppCompletionSource(new CompletionContext(s, pos, false)), `C++: ${doc}`).toBeNull()
    }
  })
})
