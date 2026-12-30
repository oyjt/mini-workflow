import { z } from 'zod'

/** 仅识别历史附件协议，拒绝新输入并保护旧数据，不支持读取附件。 */
export const hasAttachments = (input: unknown): boolean =>
  Boolean(
    input &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    Object.hasOwn(input, 'attachments'),
  )

export const calculatorSchema = z
  .strictObject({
    operation: z.enum([
      'add',
      'subtract',
      'multiply',
      'divide',
      'percentage',
      'sum',
      'average',
      'min',
      'max',
    ]),
    values: z.array(z.number().finite().min(-1e100).max(1e100)).min(1).max(100),
  })
  .superRefine((value, ctx) => {
    if (
      ['add', 'subtract', 'multiply', 'divide', 'percentage'].includes(value.operation) &&
      value.values.length !== 2
    )
      ctx.addIssue({ code: 'custom', path: ['values'], message: '该运算需要两个数字' })
  })
