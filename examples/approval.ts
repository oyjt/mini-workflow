import { ExecutorRegistry, WorkflowEngine, type WorkflowDefinition } from '../src/index.ts'
const definition: WorkflowDefinition = {
  id: 'human',
  nodes: [
    { id: 'draft', executor: 'mock' },
    { id: 'approval', kind: 'approval' },
    { id: 'deliver', executor: 'mock' },
  ],
  edges: [
    { from: 'draft', to: 'approval' },
    { from: 'approval', to: 'deliver' },
  ],
}
const engine = new WorkflowEngine(
  new ExecutorRegistry().register('mock', (ctx) => ({ node: ctx.nodeId, upstream: ctx.upstream })),
)
const id = engine.createRun(definition)
console.log('首次运行：', (await engine.execute(id)).status)
engine.approve(id, 'approval', { approved: true, output: { user: 'demo' } })
console.log('批准后：', (await engine.resume(id)).status)
