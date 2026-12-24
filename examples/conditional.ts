import {
  ExecutorRegistry,
  WorkflowEngine,
  type WorkflowDefinition,
  type JsonValue,
} from '../src/index.ts'
const definition: WorkflowDefinition = {
  id: 'conditional',
  nodes: [
    ...['route', 'front', 'back'].map((id) => ({ id, executor: 'mock' })),
    { id: 'merge', executor: 'mock', join: 'none_failed_min_one_success' },
  ],
  edges: [
    { from: 'route', to: 'front', when: { op: 'eq', path: ['type'], value: 'front' } },
    { from: 'route', to: 'back', when: { op: 'eq', path: ['type'], value: 'back' } },
    { from: 'front', to: 'merge' },
    { from: 'back', to: 'merge' },
  ],
}
const registry = new ExecutorRegistry().register('mock', (ctx): JsonValue => {
  if (ctx.nodeId === 'route') return { type: 'front' }
  return { node: ctx.nodeId, upstream: ctx.upstream }
})
const engine = new WorkflowEngine(registry)
console.log(JSON.stringify((await engine.execute(engine.createRun(definition))).nodes, null, 2))
