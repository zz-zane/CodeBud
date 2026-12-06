# 43 · 简易 VS Code：Java 全适配

> 状态：**已批准，实施中**（2026-12-06）。用户要求：「运行代码」页做成简易 VS Code（不要插件，要基础编程需要的东西），**先把 Java 做完整**；docs/42（AI 放入代码框 + 报错行定位，设计稿 29/30 已批准）并入本任务。
> 分工：**我（Claude）+ agy 写代码，Codex 负责测试**。C / C++ / Python 在 Java 验收后再接。

## 0. 范围（Java）

| # | 功能 | 负责 | 状态 |
|---|---|---|---|
| J1 | 输出框互动输入（Scanner 读键盘：输出实时显示，输出框里直接输入，Enter 发送，Ctrl+Z 结束输入，不套 10 秒超时） | Claude | ✅ e2a6fc8 |
| J2 | 报错定位（docs/42 §2）：编辑器报错行浅红底 + 左红条 + 行号红点 + 行尾错误摘要，自动滚到；输出标题栏「第 N 行」跳转；改了那行 / 再次运行清除。Java 编译错误（`Main.java:25: error:`，有 `^` 的取列）与运行时异常（`at Main.main(Main.java:7)`，取第一个落在用户文件的栈帧） | Claude | ✅ 79b7229 |
| J3 | AI 放入代码框（docs/42 §1）：AI 回答里 Java 代码块「放入代码框」按钮；代码框为空时回答结束自动放入；提示带「撤销」；不在运行代码页时先跳过去；手机不显示 | Claude | ✅ c229756 |
| J4 | Java 自动补全：关键字、本文件里出现过的标识符、常用代码片段（main、sout、fori、foreach、if / else、while、Scanner 读输入、class、方法）、常用 API 成员（`System.out.println/printf/print`，`Scanner` 的 nextInt/nextLine/next/nextDouble/hasNext…，`String`、`Math`、`Arrays`、`ArrayList`、`HashMap` 常用方法） | agy | ✅ 4b6e8c5 |
| J5 | 查找 / 替换（Ctrl+F / Ctrl+H）、选中下一个相同（Ctrl+D）、跳到行（Ctrl+G）：用 `@codemirror/search`（新依赖，见 §2），面板中文、样式用设计令牌 | agy | ✅ 4b6e8c5 |
| J6 | 整理缩进（Shift+Alt+F：按 Java 语法重新缩进全文 / 选区） | agy | ✅ 4b6e8c5 |
| J7 | 快捷键与状态栏：Ctrl+Enter / F5 运行、Shift+F5 停止；代码框底部状态栏「行 N，列 M · Java · UTF-8 · 快捷键」，点「快捷键」弹出一览 | Claude | ✅ 见下 |
| J8 | 多文件（Java 多个类分文件）：文件标签、新建 / 重命名 / 删除，运行时一起编译、自动找含 main 的类 | 待定 | J2–J7 验收后出 Figma 再做 |
| T | 测试：Java 测试矩阵 + 代码审查（见 §3） | Codex | J1 起可测 |

## 1. 分工与冲突规避

- **agy 在独立工作树** `<本地工作区>`（分支 `vscode-agy`，`node_modules` 链到主工作树）里做 J4–J6，只改 `src/renderer/src/lib/editor-setup.ts`、新文件（`lib/java-completions.ts`、`lib/editor-search.ts` 等）和对应测试；**不碰** `CodeEditor.vue`、`RunnerPanel.vue`、`lib/md.ts`、`AiPanel.vue`、`stores/runner.ts`（这些归 Claude）。完成后在分支上提交，Claude 合并。
- **Claude 在主工作树**做 J2、J3、J7（`CodeEditor.vue` 的报错装饰放新文件 `lib/editor-errors.ts`，避免和 agy 的 `editor-setup.ts` 冲突）。
- **Codex 只测试不改代码**：在隔离 `--user-data-dir` 里实测，报告写到 `codebud-2/outputs/`。

## 1.5 设计稿

Figma `x7FDSx6ijRSw4ZTjcyWgj8`：29 报错行定位（48:283）、30 AI 放入代码框（48:389）——用户已批准；31 编辑器查找替换 / 补全 / 状态栏（49:327，截图 `docs/43-ui/31-editor-search-completion-status.png`）。

## 2. 新依赖

`@codemirror/search` ^6.7.3（CodeMirror 官方、纯 JS，依赖 `@codemirror/state` / `view` / `crelt`，均已在用）。登记见 docs/12 §1.1。

## 3. 测试（Codex）

Java 测试矩阵（每条：代码、操作、期望）：
1. 互动输入：单次 nextInt、多次输入、nextLine 与 nextInt 混用、读到 EOF（`while (sc.hasNextInt())` + Ctrl+Z）、中文输入、预填输入 + 继续输入、程序不读输入直接结束、运行中按停止。
2. 编译错误：拼写错误（cannot find symbol）、缺分号、类型不匹配、多处错误 → 报错行标记、「第 N 行」跳转、改行后清除。
3. 运行时异常：除以零、数组越界、空指针、`Integer.parseInt` 格式错误 → 定位到用户代码那一行。
4. 输出边界：死循环打印（自动停止，界面不卡）、死循环不打印（按停止）、大量输出、`System.out.print` 不换行的提示。
5. 编辑器：补全（片段、API、本文件标识符）、查找替换、Ctrl+D、跳到行、整理缩进、快捷键运行 / 停止、状态栏行列。
6. AI 放入代码框：空代码框自动放入、有内容时只出按钮、撤销、跨页跳转、语言切换。
7. 课文里的内嵌运行器同样可用；手机端不出现这些入口。

## 4. 进度记录

- J1 e2a6fc8；Codex 第一轮（19 项 14 过）找出的 5 个问题在 ef430b2 修掉：失控输出只停一次且不再转发、编译期间的输入排队、预填补换行、回显与 UTF-8 跨块分开解码、输入法组字的 Enter 不送出。
- 测试一律后台：`MIAI_TEST_HIDDEN=1`（d6431c6，窗口照常渲染但不显示），所有 worker 已通知。
- J2 79b7229、J3 c229756、J7 见本次提交；J4–J6 由 agy 在 `vscode-agy` 分支进行中。
- Codex 第二轮：J2 跳转行号过时、组字完成后的 Enter 两个问题在 9f22c79 修掉。agy 的 J4–J6（4b6e8c5）合并为 1004984，全部 3,500 个测试通过。待 Codex 第三轮（J4–J7、课文运行器、手机）。
- Codex 第三轮 28 项 27 过；课文内嵌卡无法输入 / 停止在 13a4357 修掉（共用 RunLiveInput），手机直达练习场不显示桌面快捷键。第三轮复测 7/7 通过（vscode-java-test-4.md）。J1–J7 全部验收；J8 多文件待定。

## 5. J8 多文件（设计稿待确认，2026-12-06）

Figma：32 运行代码 · 多文件（50:358，`docs/43-ui/32-multifile-playground.png`）、33 新建与删除（50:482，`33-multifile-new-delete.png`）；新组件 `Editor/FileTab`（50:352）。

- 代码框顶部是文件标签：每个 `.java` 一个；▶ 标出含 `main` 的入口（多个时用当前标签里的那个），运行按钮写「运行 Main」。
- 「+ 新建文件」在标签栏里直接输入类名，Enter 创建并写好 `public class 名字 { }`；名字只能用字母、数字、下划线，不能重名，文件名与类名一致。双击标签重命名（规则同新建）。
- 删除要确认，删后可撤销；只剩一个文件时不能删。
- 运行时所有文件一起编译（javac *.java），入口按上面的规则选。
- 报错按文件统计：标签上红色数字；「↑ Student.java 第 7 行」跳转会先切到那个文件；编辑器标记照 J2。
- **自动保存**：现在练习场的代码重开软件就没了（不落盘）。多文件起改为自动保存在本机（存数据目录的新文件，按 CLAUDE.md 铁律 6 带版本号与迁移），标签栏右侧显示「已自动保存」。
- 先只做 Java；其他语言保持单文件。
- J8 核心 ab0159d（多文件编译、store、自动保存、报错带文件名）后台实测通过；分页元件 JavaFileTabs.vue 由 agy 做（TASK-vscode-agy-J8.md），合并后由 Claude 整合进 RunnerPanel（按文件过滤标记、标签红色数字、跳转先切文件、编辑器按文件 key 重建以隔离撤销历史），再请 agy 背景全测。
