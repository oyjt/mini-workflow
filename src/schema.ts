import { z } from 'zod'

export const idSchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
  .refine((id) => !['constructor', 'prototype'].includes(id), '保留标识符')

export const joinRuleSchema = z.enum(['all_success', 'all_done', 'none_failed_min_one_success'])
export const pathSchema = z
  .array(z.union([z.string().min(1).max(128), z.int().nonnegative()]))
  .max(32)

/** 条件仅允许 JSON 路径比较，不接受 JS 字符串、函数或表达式。 */
export const conditionSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('eq'), path: pathSchema, value: z.json() }),
  z.strictObject({ op: z.literal('ne'), path: pathSchema, value: z.json() }),
  z.strictObject({ op: z.literal('exists'), path: pathSchema }),
])

export const retrySchema = z.strictObject({
  maxAttempts: z.int().min(1).max(100).default(1),
  initialDelayMs: z.int().nonnegative().max(3_600_000).default(100),
  multiplier: z.number().min(1).max(10).default(2),
  maxDelayMs: z.int().nonnegative().max(86_400_000).default(30_000),
})

export const nodeSchema = z
  .strictObject({
    id: idSchema,
    kind: z.enum(['task', 'approval']).default('task'),
    executor: idSchema.optional(),
    join: joinRuleSchema.default('all_success'),
    config: z.json().optional(),
    idempotent: z.boolean().default(false),
    retry: retrySchema.optional(),
    timeoutMs: z.int().positive().max(86_400_000).optional(),
  })
  .superRefine((node, ctx) => {
    if (node.kind === 'task' && !node.executor)
      ctx.addIssue({ code: 'custom', path: ['executor'], message: '任务必须指定 executor' })
    if (node.kind === 'approval' && node.executor)
      ctx.addIssue({ code: 'custom', path: ['executor'], message: '审批节点不能运行 executor' })
  })

export const edgeSchema = z.strictObject({
  from: idSchema,
  to: idSchema,
  when: conditionSchema.optional(),
})

export const workflowSchema = z.strictObject({
  id: idSchema,
  nodes: z.array(nodeSchema).min(1).max(10000),
  edges: z.array(edgeSchema).max(100000),
})
