# 45 · 练习场 C / C++ / Python 全适配

> 用户 2026-12-07：「繼續適配python,c和c++,你和agy,codex共同完成」。把 docs/43、44 先只给 Java 做的能力补到另外三门；界面沿用已批准的设计稿 32–34，不另出稿。

- **终端互动输入**（Claude）：四门语言都在终端里现敲，顶部预填输入框只在开了「原生模式」时保留（原生模式不能互动）。C / C++ 另编一个 `miai-io.c`，启动时关掉 stdout 缓冲 —— 不用 `-include`，那会替学员带进 stdio.h、忘写 #include 就不报了；Python 用 `-u`。`system("pause")` 等系统命令的 GBK 中文逐行单独解码。和 Java 一样，互动运行的上限是 10 分钟，死循环靠「停止」，不再套用户设的运行超时。练习题判分不走互动，照旧。
- **多文件**（Claude）：`shared/project-files.ts`。C 可建 .c / .h，C++ 可建 .cpp / .h / .hpp，Python 可建 .py。C / C++ 入口规则同 Java，其他带 main 的源文件不一起编译；Python 跑当前文件，当前文件被别的文件 import 时顺着往上找入口。原生模式也带上多文件（之前 Java 漏了）。
- **自动保存** `miai.playground` v1 → v2：四门语言各一套文件，迁移见 `lib/playground-storage.ts`。
- **报错定位**（Codex）：gcc / g++ 多处带列和摘要；Python 取最后一个落在学员文件里的帧。
- **补全、片段、整理缩排**（agy）：TASK-45-agy.md。

测试（2026-12-07）：Codex 43/47（其余为脚本 / 时序，agy 复核通过），agy 核心项全过；边角两处已修：字符串里的 main 被当入口（61e9d84）、半角片假名列宽。
