import { ExecutorRegistry, WorkflowEngine, type WorkflowDefinition } from '../src/index.ts'

const definition: WorkflowDefinition = {
  id: 'diamond',
  nodes: ['start', 'left', 'right', 'join'].map((id) => ({ id, executor: 'mock' })),
  edges: [
    { from: 'start', to: 'left' },
    { from: 'start', to: 'right' },
    { from: 'left', to: 'join' },
    { from: 'right', to: 'join' },
  ],
}
const registry = new ExecutorRegistry().register('mock', async (ctx) => {
  console.log('开始：', ctx.nodeId)
  if (ctx.nodeId === 'left' || ctx.nodeId === 'right') await new Promise((r) => setTimeout(r, 50))
  return { node: ctx.nodeId, upstream: ctx.upstream }
})
const engine = new WorkflowEngine(registry, { maxConcurrency: 2 })
console.log((await engine.execute(engine.createRun(definition))).status)
