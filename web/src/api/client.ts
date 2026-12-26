import { z } from 'zod'
import { documentSchema } from '../../../studio/document.ts'
import type { GenerationCategory } from '../../../studio/templates.ts'
import type { WorkflowDocument } from '../../../studio/document.ts'
export class ApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}
export async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch('/api' + path, {
    method,
    signal,
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const data: unknown = await res.json()
  if (!res.ok)
    throw new ApiError(
      z.object({ error: z.string() }).safeParse(data).data?.error ?? '请求失败',
      res.status,
    )
  return schema.parse(data)
}
const path = (id: string) => '/workflows/' + encodeURIComponent(id)
export const workflows = {
  templates: () =>
    request(
      '/templates',
      z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          description: z.string(),
          nodeCount: z.number(),
        }),
      ),
    ),
  template: (id: string) => request('/templates/' + encodeURIComponent(id), documentSchema),
  aiStatus: () =>
    request(
      '/ai/status',
      z.object({
        configured: z.boolean(),
        models: z.array(z.string()).default([]),
        outputBudgets: z
          .array(z.object({ model: z.string(), maxOutputTokens: z.int().nullable() }))
          .default([]),
        skills: z.array(z.string()).default([]),
        webTools: z.object({ search: z.boolean(), fetch: z.literal('local') }).optional(),
      }),
    ),
  generate: (prompt: string, signal?: AbortSignal, category: GenerationCategory = 'auto') =>
    request('/workflows/generate', documentSchema, 'POST', { prompt, category }, signal),
  list: (signal?: AbortSignal) =>
    request('/workflows', z.array(documentSchema), 'GET', undefined, signal),
  get: (id: string, signal?: AbortSignal) =>
    request(path(id), documentSchema, 'GET', undefined, signal),
  save: (doc: WorkflowDocument) =>
    request(
      doc.version === 0 ? '/workflows' : path(doc.definition.id),
      documentSchema,
      doc.version === 0 ? 'POST' : 'PUT',
      doc,
    ),
  remove: (doc: WorkflowDocument) =>
    request(path(doc.definition.id), z.object({ deleted: z.boolean() }), 'DELETE', {
      version: doc.version,
    }),
  validate: (doc: WorkflowDocument) =>
    request(path(doc.definition.id) + '/validate', z.object({ valid: z.boolean() }), 'POST', doc),
}
