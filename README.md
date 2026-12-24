# mini-workflow

一个轻量、可持久化、可恢复的 DAG 工作流编排引擎，面向学习及 Agent 工作流技术验证。

[源码调研](docs/research.md) · [架构设计](docs/architecture.md)

Node.js 24 + TypeScript + pnpm + Zod + node:sqlite，单包模块化，不依赖第三方工作流框架。当前 v0.2.0 实现 DAG 校验与内存依赖驱动执行引擎。能力以实际测试与源码为准。

## 快速开始

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm example:sequential
pnpm example:parallel
```

```ts
import { ExecutorRegistry, WorkflowEngine } from './src/index.ts'

const registry = new ExecutorRegistry().register('echo', ({ input, upstream }) => ({ input, upstream }))
const engine = new WorkflowEngine(registry, { maxConcurrency: 2 })
const runId = engine.createRun({
  id: 'demo',
  nodes: [{ id: 'first', executor: 'echo' }, { id: 'second', executor: 'echo' }],
  edges: [{ from: 'first', to: 'second' }],
}, { message: '你好' })
const result = await engine.execute(runId)
console.log(result.status, result.nodes.second?.output)
```

Phase 2 默认使用 MemoryStore：节点状态与快照同步提交给内存存储，不声称进程重启可恢复。当前仅支持 all_success 普通任务；条件边、审批、重试、超时等配置显式拒绝，后续阶段增加真实能力。
