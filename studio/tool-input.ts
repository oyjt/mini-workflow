import { z } from 'zod'

export const attachmentNameSchema = z
  .string()
  .min(1)
  .max(120)
  .refine((name) => !/[\\/:]/.test(name) && Array.from(name).every((ch) => ch.charCodeAt(0) >= 32))
  .refine(
    (name) =>
      !name.includes('..') &&
      /\.(txt|md|markdown|json|csv|ts|tsx|js|jsx|py|go|rs|java|c|cpp|h|css|html|sql|sh|yaml|yml)$/i.test(
        name,
      ),
    '仅允许本次运行的文本附件名称',
  )
const attachmentSchema = z.strictObject({
  name: attachmentNameSchema,
  text: z
    .string()
    .min(1)
    .max(32_000)
    .refine(
      (t) => !t.includes(String.fromCharCode(0)) && !t.includes('\uFFFD'),
      '附件必须为有效文本',
    ),
})
/** 用户直接提交文本，不访问文件系统；名称仅为本次运行的索引。 */
export const attachmentInputSchema = z
  .strictObject({
    task: z.string().trim().min(1).max(8000),
    attachments: z.array(attachmentSchema).min(1).max(4),
  })
  .superRefine((value, ctx) => {
    if (
      new Set(value.attachments.map((a) => a.name)).size !== value.attachments.length ||
      value.attachments.reduce((n, a) => n + a.text.length, 0) > 64_000
    )
      ctx.addIssue({
        code: 'custom',
        path: ['attachments'],
        message: '附件名称必须唯一，总文本不超过 64000 字符',
      })
  })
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
