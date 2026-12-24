import { ExecutorRegistry, WorkflowEngine, type WorkflowDefinition } from '../src/index.ts'

const definition: WorkflowDefinition = {
  id: 'sequential',
  nodes: [
    { id: 'start', executor: 'mock' },
    { id: 'finish', executor: 'mock' },
  ],
  edges: [{ from: 'start', to: 'finish' }],
}
const registry = new ExecutorRegistry().register('mock', (ctx) => ({
  node: ctx.nodeId,
  input: ctx.input,
  upstream: ctx.upstream,
}))
const engine = new WorkflowEngine(registry)
const run = await engine.execute(engine.createRun(definition, { goal: '演示顺序执行' }))
console.log(JSON.stringify(run, null, 2))
