import { z } from 'zod'
import type {
  WorkflowRun,
  WorkflowEvent,
  JsonValue,
  ReconciliationDecision,
} from '../../../src/types.ts'
import type { ParsedDocument } from '../../../studio/document.ts'
import {
  runSummaryPageSchema,
  runSummarySchema,
  type RunSummaryQuery,
} from '../../../studio/run-summary.ts'
import { request } from './client.ts'
import { usageSchema } from '../../../studio/run-usage.ts'
export const runSchema = z.custom<WorkflowRun>(
  (value) =>
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'nodes' in value &&
    typeof value.nodes === 'object' &&
    'definition' in value &&
    'status' in value,
)
export const eventSchema = z.custom<WorkflowEvent>(
  (value) =>
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'number' &&
    'runId' in value &&
    'type' in value &&
    'detail' in value,
)
const path = (id: string) => '/runs/' + encodeURIComponent(id)
const lineageSchema = z.object({
  id: z.string(),
  status: z.string(),
  round: z.number(),
  target: z.string().nullable(),
  allowed: z.boolean(),
  usage: usageSchema.extend({ partial: z.boolean(), attempts: z.number() }).optional(),
})
const deletePreviewSchema = z.object({ records: z.array(lineageSchema), allowed: z.boolean() })
const reworkPreviewSchema = z.object({
  allowed: z.boolean(),
  reason: z.string().nullable(),
  round: z.number(),
  reused: z.array(z.string()),
  rerun: z.array(z.string()),
})
export type LineageRecord = z.infer<typeof lineageSchema>
export type DeletePreview = z.infer<typeof deletePreviewSchema>
export type ReworkPreview = z.infer<typeof reworkPreviewSchema>
export const runs = {
  lineage: (id: string) => request(path(id) + '/lineage', z.array(lineageSchema)),
  deletePreview: (ids: string[]) =>
    request('/runs/delete/preview', deletePreviewSchema, 'POST', { ids }),
  reworkPreview: (id: string, target: string) =>
    request(path(id) + '/rework/preview/' + encodeURIComponent(target), reworkPreviewSchema),
  remove: (ids: string[]) =>
    request('/runs/delete', z.object({ deleted: z.number() }), 'POST', { ids }),
  startTemplate: (category: string, input: JsonValue) =>
    request('/runs/template/' + encodeURIComponent(category), runSchema, 'POST', { input }),
  articleFallback: (id: string, input: JsonValue) =>
    request(path(id) + '/article-fallback', runSchema, 'POST', input),
  startDraft: (document: ParsedDocument, input: JsonValue) =>
    request('/runs/draft', runSchema, 'POST', { document, input }),
  summary: (query: Partial<RunSummaryQuery> = {}, signal?: AbortSignal) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query))
      if (value !== undefined && value !== '') params.set(key, String(value))
    return request(
      '/runs/summary?' + params.toString(),
      runSummaryPageSchema,
      'GET',
      undefined,
      signal,
    )
  },
  latest: () => request('/runs/latest', z.array(runSummarySchema)),
  get: (id: string, signal?: AbortSignal) => request(path(id), runSchema, 'GET', undefined, signal),
  start: (id: string, version: number, input: JsonValue = null) =>
    request('/workflows/' + encodeURIComponent(id) + '/runs', runSchema, 'POST', {
      version,
      input,
    }),
  rework: (id: string, target: string, feedback: string) =>
    request(path(id) + '/rework', runSchema, 'POST', { target, feedback }),
  control: (id: string, action: 'pause' | 'resume' | 'cancel') =>
    request(path(id) + '/' + action, runSchema, 'POST', {}),
  approve: (id: string, nodeId: string, approved: boolean) =>
    request(path(id) + '/nodes/' + encodeURIComponent(nodeId) + '/approve', runSchema, 'POST', {
      approved,
    }),
  reconcile: (
    id: string,
    nodeId: string,
    decision: ReconciliationDecision,
    expectedAttempt: number,
  ) =>
    request(path(id) + '/nodes/' + encodeURIComponent(nodeId) + '/reconcile', runSchema, 'POST', {
      ...decision,
      expectedAttempt,
      continueRun: true,
    }),
}
