import {
  ExecutorRegistry,
  WorkflowEngine,
  type RunStore,
  type WorkflowDefinition,
} from '../../src/index.ts'

/** Mock 研发 DAG：不调用真实模型、不创建/修改任何用户代码文件。 */
const roles = [
  'requirements',
  'design',
  'planning',
  'frontend',
  'backend',
  'review',
  'test',
  'delivery',
] as const
export const codingWorkflow: WorkflowDefinition = {
  id: 'codingWorkflow',
  nodes: [
    ...roles.map((id) => ({ id, executor: 'mock-coding' })),
    { id: 'approval', kind: 'approval' },
  ],
  edges: [
    { from: 'requirements', to: 'design' },
    { from: 'design', to: 'planning' },
    { from: 'planning', to: 'frontend' },
    { from: 'planning', to: 'backend' },
    { from: 'frontend', to: 'review' },
    { from: 'backend', to: 'review' },
    { from: 'review', to: 'test' },
    { from: 'test', to: 'approval' },
    { from: 'approval', to: 'delivery' },
  ],
}
const artifacts: Record<(typeof roles)[number], string> = {
  requirements: '需求清单（Mock）',
  design: '架构与接口设计（Mock）',
  planning: '开发任务划分（Mock）',
  frontend: '前端实现产物（Mock）',
  backend: '后端实现产物（Mock）',
  review: '代码审查报告（Mock）',
  test: '测试验收报告（Mock）',
  delivery: '交付清单（Mock）',
}

/** 可选持久化 store；trace 仅用于示例观察并发顺序。 */
export function createMockCodingEngine(store?: RunStore, trace: string[] = []): WorkflowEngine {
  const registry = new ExecutorRegistry().register('mock-coding', async (ctx) => {
    trace.push('start:' + ctx.nodeId)
    if (ctx.nodeId === 'frontend' || ctx.nodeId === 'backend')
      await new Promise((resolve) => setTimeout(resolve, 20))
    trace.push('end:' + ctx.nodeId)
    return {
      role: ctx.nodeId,
      artifact: artifacts[ctx.nodeId as (typeof roles)[number]] ?? 'Mock',
      upstream: ctx.upstream,
    }
  })
  return new WorkflowEngine(registry, { store, maxConcurrency: 2 })
}
