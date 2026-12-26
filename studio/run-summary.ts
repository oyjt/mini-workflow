import { z } from 'zod'
import type { WorkflowRun } from '../src/types.ts'
import { runUsage, usageSchema } from './run-usage.ts'
import { isRunTerminal } from '../src/state.ts'

export function taskTitleFromInput(input: unknown, fallback: string) {
  const raw = input
  let title = typeof raw === 'string' ? raw : ''
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const key of ['task', 'title', 'prompt', 'input', 'url', 'requirement']) {
      const value = (raw as Record<string, unknown>)[key]
      if (typeof value === 'string' && value.trim()) {
        title = value
        break
      }
    }
  }
  title = title
    .trim()
    .split(/\r?\n/)[0]!
    .replace(/^#{1,6}\s+/, '')
    .replace(/\s+/g, ' ')
  return title.length > 100 ? title.slice(0, 100) + '…' : title || fallback
}
export const runStatusSchema = z.enum([
  'pending',
  'running',
  'succeeded',
  'failed',
  'waiting_approval',
  'paused',
  'uncertain',
  'cancelled',
])
export const runSummaryQuerySchema = z
  .strictObject({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(10),
    q: z.string().trim().max(200).optional(),
    workflowName: z.string().max(120).optional(),
    workflowId: z.string().max(64).optional(),
    status: runStatusSchema.optional(),
    from: z.coerce.number().int().nonnegative().optional(),
    to: z.coerce.number().int().nonnegative().optional(),
  })
  .refine(
    (q) => q.from === undefined || q.to === undefined || q.from <= q.to,
    '开始时间不能晚于结束时间',
  )
export type RunSummaryQuery = z.infer<typeof runSummaryQuerySchema>
export const runSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  workflowId: z.string(),
  workflowName: z.string(),
  status: runStatusSchema,
  createdAt: z.number(),
  updatedAt: z.number(),
  usage: usageSchema.extend({ partial: z.boolean(), attempts: z.number() }),
  canDelete: z.boolean(),
  round: z.number(),
  parentId: z.string().nullable(),
  rootId: z.string(),
})
export type RunSummary = z.infer<typeof runSummarySchema>
export const runSummaryPageSchema = z.object({
  items: z.array(runSummarySchema),
  total: z.number(),
  workflowOptions: z.array(z.string()),
})
export function summarizeRun(run: WorkflowRun, workflowName: string, title: string): RunSummary {
  return {
    id: run.id,
    title,
    workflowId: run.definition.id,
    workflowName,
    status: run.status,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    usage: runUsage(run),
    canDelete:
      isRunTerminal(run.status) && !Object.values(run.nodes).some((n) => n.status === 'uncertain'),
    round: run.rework?.round ?? 0,
    parentId: run.rework?.parentId ?? null,
    rootId: run.rework?.rootId ?? run.id,
  }
}
