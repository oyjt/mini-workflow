import {
  calculatorSchema,
  attachmentInputSchema,
  attachmentNameSchema,
} from '../studio/tool-input.ts'
import { ExecutorFailure } from '../src/executor.ts'
import { z } from 'zod'
import type { JsonValue } from '../src/types.ts'

export class AgentToolError extends Error {}
export function calculate(input: z.infer<typeof calculatorSchema>) {
  const { operation, values } = calculatorSchema.parse(input)
  const a = values[0]!,
    b = values[1]!
  const sum = () => values.reduce((n, v) => n + v, 0)
  let result: number
  switch (operation) {
    case 'add':
      result = a + b
      break
    case 'subtract':
      result = a - b
      break
    case 'multiply':
      result = a * b
      break
    case 'divide':
      if (b === 0) throw new AgentToolError('除数不能为零')
      result = a / b
      break
    case 'percentage':
      result = (a * b) / 100
      break
    case 'sum':
      result = sum()
      break
    case 'average':
      result = sum() / values.length
      break
    case 'min':
      result = Math.min(...values)
      break
    case 'max':
      result = Math.max(...values)
      break
  }
  if (!Number.isFinite(result)) throw new AgentToolError('计算结果超出有限数值范围')
  return { operation, result }
}

export function attachmentInput(input: unknown) {
  const parsed = attachmentInputSchema.safeParse(input)
  if (!parsed.success)
    throw new ExecutorFailure(
      '附件输入格式无效，使用 task 与 attachments 文本；不允许路径、重复名称或超限内容',
      { code: 'input_error' },
    )
  return parsed.data
}

export const readFileSchema = z.strictObject({ name: attachmentNameSchema })
/** 正文只能来自当前运行显式输入的附件；不接受文件路径或运行 ID。 */
export function readAuthorizedFile(input: ReturnType<typeof attachmentInput>, name: string) {
  const parsed = readFileSchema.safeParse({ name })
  const file = parsed.success && input.attachments.find((item) => item.name === parsed.data.name)
  if (!file) throw new AgentToolError('该附件未在本次运行授权，或名称无效')
  return { name: file.name, text: file.text, source: 'user_attachment' }
}

/** 去除通过 Start、Task 透传或历史结构复制的原始附件；只有 read_file 能取原文。 */
export function redactAttachments(value: JsonValue, depth = 0): JsonValue {
  if (depth > 100) throw new ExecutorFailure('任务输入层级过深', { code: 'input_error' })
  if (Array.isArray(value)) return value.map((item) => redactAttachments(item, depth + 1))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === 'attachments' && Array.isArray(item)
        ? item.map((file) =>
            file &&
            typeof file === 'object' &&
            !Array.isArray(file) &&
            typeof file.name === 'string'
              ? { name: file.name }
              : null,
          )
        : redactAttachments(item, depth + 1),
    ]),
  )
}
