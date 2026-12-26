import { z } from 'zod'
import type {
  WorkflowRun,
  WorkflowEvent,
  JsonValue,
  ReconciliationDecision,
} from '../../../src/types.ts'
import type { ParsedDocument } from '../../../studio/document.ts'
import { request } from './client.ts'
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
export const runs = {
  remove: (ids: string[]) =>
    request('/runs/delete', z.object({ deleted: z.number() }), 'POST', { ids }),
  startTemplate: (category: string, input: JsonValue) =>
    request('/runs/template/' + encodeURIComponent(category), runSchema, 'POST', { input }),
  startDraft: (document: ParsedDocument, input: JsonValue) =>
    request('/runs/draft', runSchema, 'POST', { document, input }),
  list: () => request('/runs', z.array(runSchema)),
  get: (id: string, signal?: AbortSignal) => request(path(id), runSchema, 'GET', undefined, signal),
  start: (id: string, version: number, input: JsonValue = null) =>
    request('/workflows/' + encodeURIComponent(id) + '/runs', runSchema, 'POST', {
      version,
      input,
    }),
  rework: (id: string, target: string, feedback: string) =>
    request(path(id) + '/rework', runSchema, 'POST', { target, feedback }),
  children: (id: string) =>
    request(path(id) + '/rework', z.array(z.object({ id: z.string(), status: z.string() }))),
  control: (id: string, action: 'pause' | 'resume' | 'cancel') =>
    request(path(id) + '/' + action, runSchema, 'POST', {}),
  approve: (id: string, nodeId: string, approved: boolean) =>
    request(path(id) + '/nodes/' + encodeURIComponent(nodeId) + '/approve', runSchema, 'POST', {
      approved,
    }),
  reconcile: (id: string, nodeId: string, decision: ReconciliationDecision) =>
    request(
      path(id) + '/nodes/' + encodeURIComponent(nodeId) + '/reconcile',
      runSchema,
      'POST',
      decision,
    ),
}
