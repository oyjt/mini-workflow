import type { z } from 'zod'
import type {
  conditionSchema,
  edgeSchema,
  joinRuleSchema,
  nodeSchema,
  retrySchema,
  workflowSchema,
} from './schema.ts'

/** 可持久化值；执行器不能存储函数、undefined 或运行时句柄。 */
export type JsonValue = z.infer<ReturnType<typeof z.json>>
export type Condition = z.infer<typeof conditionSchema>
export type JoinRule = z.infer<typeof joinRuleSchema>
export type RetryPolicy = z.input<typeof retrySchema>
export type NodeDefinition = z.input<typeof nodeSchema>
export type EdgeDefinition = z.input<typeof edgeSchema>
export type WorkflowDefinition = z.input<typeof workflowSchema>
export type ParsedNode = z.output<typeof nodeSchema>
export type ParsedWorkflow = z.output<typeof workflowSchema>
