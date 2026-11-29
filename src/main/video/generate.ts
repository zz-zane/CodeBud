import { gradeByRun } from '../../shared/run-grading'

/** 讲解动画里示例代码的真跑核对：输出与写死的 expectedOutput 一致（换行差异忽略） */
export function matchesTraceOutput(expectedOutput: string, actualOutput: string): boolean {
  return gradeByRun(expectedOutput, actualOutput)
}
