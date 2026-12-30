import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { idSchema } from '../../src/schema.ts'
import { runSummaryQuerySchema } from '../../studio/run-summary.ts'
import { categorySchema } from '../../studio/templates.ts'
import { articleFallbackContext, articleFallbackKind } from '../../studio/article-fallback.ts'
import { manualArticleSchema } from '../../studio/web-input.ts'
import { documentSchema, runDocument, validateDocument } from '../../studio/document.ts'
import { buildBuiltinDocument } from '../ai.ts'
import { compileGraph } from '../../src/graph.ts'
import { edgeState } from '../../src/router.ts'
import type { NodeRun } from '../../src/types.ts'
import { bindingPaths, validateReconcileOutput } from '../../studio/reconcile.ts'
import { StudioError } from '../storage.ts'
import { StudioService } from '../service.ts'
const runId = z.uuid()
const approval = z.strictObject({ approved: z.boolean(), output: z.json().optional() })
const reconciliationOptions = {
  expectedAttempt: z.int().positive(),
  continueRun: z.boolean().default(false),
}
const reconcile = z.discriminatedUnion('action', [
  z.strictObject({
    ...reconciliationOptions,
    action: z.literal('succeeded'),
    reason: z.string().trim().min(1).max(4000),
    output: z.json(),
  }),
  z.strictObject({
    ...reconciliationOptions,
    action: z.literal('failed'),
    reason: z.string().trim().min(1).max(4000),
    error: z.string().trim().min(1).max(4000),
  }),
  z.strictObject({
    ...reconciliationOptions,
    action: z.literal('retry'),
    reason: z.string().trim().min(1).max(4000),
  }),
])
export function runRoutes(service: StudioService, searchEnabled = false, remote = false) {
  const app = new Hono()
  app.get('/summary', (c) =>
    c.json(service.runSummaryPage(runSummaryQuerySchema.parse(c.req.query()))),
  )
  app.get('/latest', (c) => c.json(service.latestRunSummaries()))
  app.post('/delete/preview', async (c) => {
    const { ids } = z
      .strictObject({ ids: z.array(runId).min(1).max(1000) })
      .parse(await c.req.json())
    return c.json(service.deletePreview(ids))
  })
  app.post('/delete', async (c) => {
    const { ids } = z
      .strictObject({ ids: z.array(runId).min(1).max(1000) })
      .parse(await c.req.json())
    return c.json({ deleted: service.deleteRuns(ids) })
  })
  app.post('/template/:category', async (c) => {
    const category = categorySchema.exclude(['custom']).parse(c.req.param('category'))
    const { input } = z.strictObject({ input: z.json().default(null) }).parse(await c.req.json())
    return c.json(
      service.startSnapshot(buildBuiltinDocument(category, searchEnabled, input, remote), input),
      201,
    )
  })
  app.post('/draft', async (c) => {
    const { document, input } = z
      .strictObject({ document: documentSchema, input: z.json().default(null) })
      .parse(await c.req.json())
    return c.json(service.startSnapshot(document, input), 201)
  })
  app.get('/:id', (c) => c.json(service.read(runId.parse(c.req.param('id')))))
  app.post('/:id/article-fallback', async (c) => {
    const failed = service.read(runId.parse(c.req.param('id')))
    const kind = articleFallbackKind(failed)
    if (!kind) throw new StudioError('只有网页实际读取失败的运行才能补录原文。')
    const supplement = manualArticleSchema.parse(await c.req.json())
    const original = articleFallbackContext(failed)
    if (
      (supplement.url && supplement.url !== original.url) ||
      (supplement.task && supplement.task !== original.task)
    )
      throw new StudioError('补录必须沿用失败任务的来源与任务要求。')
    const input = manualArticleSchema.parse({
      source: 'manual',
      text: supplement.text,
      ...(supplement.title ? { title: supplement.title } : {}),
      ...(original.url ? { url: original.url } : {}),
      ...(original.task ? { task: original.task } : {}),
    })
    const doc =
      kind === 'tavily'
        ? buildBuiltinDocument('knowledge', searchEnabled, input, remote)
        : { ...runDocument(failed), version: 0 }
    return c.json(service.startSnapshot(validateDocument(doc), input, true), 201)
  })
  app.get('/:id/lineage', (c) => c.json(service.lineage(runId.parse(c.req.param('id')), true)))
  app.get('/:id/rework/preview/:target', (c) =>
    c.json(
      service.reworkPreview(runId.parse(c.req.param('id')), idSchema.parse(c.req.param('target'))),
    ),
  )
  app.post('/:id/rework', async (c) => {
    const body = z
      .strictObject({ target: idSchema, feedback: z.string().trim().min(1).max(4000) })
      .parse(await c.req.json())
    return c.json(service.rework(runId.parse(c.req.param('id')), body.target, body.feedback), 201)
  })
  app.post('/:id/pause', async (c) => {
    z.strictObject({}).parse(await c.req.json())
    const id = runId.parse(c.req.param('id'))
    service.read(id)
    return c.json(service.engine.pause(id))
  })
  app.post('/:id/cancel', async (c) => {
    z.strictObject({}).parse(await c.req.json())
    const id = runId.parse(c.req.param('id'))
    service.read(id)
    return c.json(service.engine.cancel(id))
  })
  app.post('/:id/resume', async (c) => {
    z.strictObject({}).parse(await c.req.json())
    const id = runId.parse(c.req.param('id'))
    return c.json(service.launch(id, true))
  })
  app.post('/:id/nodes/:nodeId/approve', async (c) => {
    const id = runId.parse(c.req.param('id')),
      nodeId = idSchema.parse(c.req.param('nodeId'))
    service.read(id)
    const run = service.engine.approve(id, nodeId, approval.parse(await c.req.json()))
    if (run.status === 'waiting_approval' && !run.pauseRequested) service.launch(id, true)
    return c.json(service.read(id))
  })
  app.post('/:id/nodes/:nodeId/reconcile', async (c) => {
    const id = runId.parse(c.req.param('id')),
      node = idSchema.parse(c.req.param('nodeId'))
    const { expectedAttempt, continueRun, ...decision } = reconcile.parse(await c.req.json())
    const run = service.read(id)
    const current = run.nodes[node]
    if (current?.attempts !== expectedAttempt)
      throw new StudioError('执行次数已变化，请刷新查看当前处理状态；不会重复执行旧的授权。', 409)
    if (decision.action === 'succeeded' && current?.status === 'uncertain') {
      // 只预演本次成功会激活的依赖，不改变快照或提前消费核实决定。
      const graph = compileGraph(run.definition)
      if (graph.nodes.get(node)?.executor === 'verify')
        throw new StudioError('未取得可确认的验收报告，不能手工判定验收通过；请重试或按失败处理。')
      const source: NodeRun = { ...current, status: 'succeeded', output: decision.output }
      const nodes = { ...run.nodes, [node]: source }
      const targets = new Set<string>()
      if (!run.cancelRequested) {
        for (const edge of graph.outgoing.get(node) ?? []) {
          if (edgeState(edge, source) !== 'success') continue
          const target = graph.nodes.get(edge.to)!
          const states = (graph.incoming.get(edge.to) ?? []).map((incoming) =>
            edgeState(incoming, nodes[incoming.from]!),
          )
          // 未完成的父节点后续可能成功；只有已确定阻断汇合的边才排除校验。
          const impossible =
            target.join === 'all_success'
              ? states.some((state) => state === 'failure' || state === 'skip')
              : target.join === 'none_failed_min_one_success' && states.includes('failure')
          if (!impossible) targets.add(edge.to)
        }
      }
      const check = validateReconcileOutput(
        decision.output,
        bindingPaths(run.definition, node, targets),
        graph.nodes.get(node),
      )
      if (!check.ok) throw new StudioError(check.message)
    }
    return c.json(service.reconcile(id, node, decision, continueRun))
  })
  app.get('/:id/events', (c) => {
    const id = runId.parse(c.req.param('id'))
    service.read(id)
    let cursor = z.coerce
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .parse(c.req.header('last-event-id') ?? c.req.query('after') ?? 0)
    const store = service.store
    // Subscribe before replay. Use sequence generation as a wake signal, not in-memory payload.
    return streamSSE(c, async (stream) => {
      let generation = 0,
        wake: (() => void) | undefined
      const unsubscribe = store.subscribe(id, () => {
        generation++
        wake?.()
      })
      stream.onAbort(() => {
        unsubscribe()
        wake?.()
      })
      try {
        while (!stream.aborted) {
          const seen = generation
          // 已删除记录的订阅自然结束；客户端重连时会收到 404。
          try {
            service.read(id)
          } catch {
            await stream.writeSSE({ event: 'deleted', data: '{}' })
            break
          }
          const events = store.eventsAfter(id, cursor, 200)
          for (const event of events) {
            if (stream.aborted) break
            await stream.writeSSE({
              event: 'workflow',
              id: String(event.id),
              data: JSON.stringify(event),
            })
            cursor = event.id
          }
          if (events.length === 200) continue
          if (generation !== seen) continue
          await stream.writeSSE({ event: 'snapshot', data: JSON.stringify(service.read(id)) })
          if (generation !== seen) continue
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              wake = undefined
              resolve()
            }, 15000)
            wake = () => {
              clearTimeout(timer)
              wake = undefined
              resolve()
            }
            if (stream.aborted || generation !== seen) wake()
          })
        }
      } finally {
        unsubscribe()
        wake?.()
      }
    })
  })
  return app
}
export function startRunRoute(service: StudioService) {
  const app = new Hono()
  app.post('/:id/runs', async (c) => {
    const { version, input } = z
      .strictObject({ version: z.int().positive(), input: z.json().default(null) })
      .parse(await c.req.json())
    const id = idSchema.parse(c.req.param('id'))
    return c.json(service.start(id, version, input), 201)
  })
  return app
}
