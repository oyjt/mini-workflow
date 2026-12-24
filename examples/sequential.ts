import { compileGraph, type WorkflowDefinition } from '../src/index.ts'

const definition: WorkflowDefinition = {
  id: 'sequential',
  nodes: [
    { id: 'start', executor: 'mock' },
    { id: 'finish', executor: 'mock' },
  ],
  edges: [{ from: 'start', to: 'finish' }],
}
console.log('拓扑顺序：', compileGraph(definition).order)
