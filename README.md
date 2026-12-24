# mini-workflow

一个轻量、可持久化、可恢复的 DAG 工作流编排引擎，面向学习及 Agent 工作流技术验证。

[源码调研](docs/research.md) · [架构设计](docs/architecture.md)

Node.js 24 + TypeScript + pnpm + Zod + node:sqlite，单包模块化，不依赖第三方工作流框架。当前 v0.3.0 实现 DAG 校验、依赖驱动执行引擎及流程控制。能力以实际测试与源码为准。

## 快速开始

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm example:sequential
pnpm example:parallel
pnpm example:conditional
pnpm example:approval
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

Phase 3 默认使用 MemoryStore：节点状态与快照同步提交给内存存储，不声称进程重启可恢复。三种汇合规则、条件路由、人工审批、暂停/恢复、协作式取消已接入。重试及超时在 Phase 4 增加；当前显式拒绝这些配置。

条件边以来源节点输出为根，支持 `{op:'eq',path:['kind'],value:'frontend'}`、ne、exists。所有条件独立判定，可以 fan-out；路径只读自有 JSON 属性，无 eval。all_success 要求每条边成功；all_done 允许失败且至少一条选中；none_failed_min_one_success 无失败且至少一条成功。全未选中的分支保持跳过。

审批节点 `{id:'review',kind:'approval'}` 不执行注册函数、不占普通执行槽。执行到等待状态后，用 `engine.approve(runId,'review',{approved:true,output:{comment:'同意'}})` 再 `await engine.resume(runId)`；相同决定重复提交不修改状态，冲突决定拒绝。暂停只阻止新节点领取，完成当前节点到达安全边界后恢复；取消会向运行节点发 AbortSignal。若非幂等节点被取消后返回错误，其效果无法确定，进入 uncertain 而非声称撤销。
