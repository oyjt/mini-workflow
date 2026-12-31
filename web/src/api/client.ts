import { z } from 'zod'
import { documentSchema } from '../../../studio/document.ts'
import type { GenerationCategory } from '../../../studio/templates.ts'
import type { WorkflowDocument } from '../../../studio/document.ts'
export class ApiError extends Error {
  readonly status: number
  readonly code?: string
  readonly detail?: unknown
  constructor(message: string, status: number, code?: string, detail?: unknown) {
    const budget = z
      .object({ finishReason: z.literal('length'), maxOutputTokens: z.int().nullable() })
      .safeParse(detail).data
    super(
      budget
        ? message +
            '（实际配置预算：' +
            (budget.maxOutputTokens?.toLocaleString() ?? 'Provider 默认') +
            ' Token）'
        : message,
    )
    this.status = status
    this.code = code
    this.detail = detail
  }
}
export async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
  onSuccess?: (response: Response) => void,
): Promise<T> {
  const res = await fetch('/api' + path, {
    method,
    signal,
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const data: unknown = await res.json()
  if (!res.ok) {
    const failure = z
      .object({ error: z.string(), code: z.string().optional(), detail: z.json().optional() })
      .safeParse(data).data
    throw new ApiError(failure?.error ?? '请求失败', res.status, failure?.code, failure?.detail)
  }
  const value = schema.parse(data)
  onSuccess?.(res)
  return value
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
        webTools: z
          .object({
            search: z.boolean(),
            fetch: z.literal('tavily'),
            provider: z.literal('tavily').optional(),
            access: z.enum(['key', 'keyless']).optional(),
          })
          .optional(),
      }),
    ),
  generate: async (prompt: string, signal?: AbortSignal, category: GenerationCategory = 'auto') => {
    let source: 'model' | 'template' = 'model'
    const document = await request(
      '/workflows/generate',
      documentSchema,
      'POST',
      { prompt, category },
      signal,
      (res) => {
        if (res.headers.get('X-Workflow-Generation') === 'template') source = 'template'
      },
    )
    return { document, source }
  },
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
}
