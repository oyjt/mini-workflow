# mini-workflow

一个轻量、可持久化、可恢复的 DAG 工作流编排引擎，面向学习及 Agent 工作流技术验证。

[源码调研](docs/research.md) · [架构设计](docs/architecture.md)

Node.js 24 + TypeScript + pnpm + Zod + node:sqlite，单包模块化，不依赖第三方工作流框架。当前 v0.4.0-alpha.1 实现 DAG 校验、执行引擎、流程控制、SQLite 存储、重试与超时。能力以实际测试与源码为准。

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

Phase 3 默认使用 MemoryStore：节点状态与快照同步提交给内存存储，不声称进程重启可恢复。三种汇合规则、条件路由、人工审批、暂停/恢复、协作式取消已接入。Phase 4a 已接入 SQLite、重试与超时。进程崩溃后中断任务的人工核实与恢复验证将在 Phase 4b 完成。

条件边以来源节点输出为根，支持 `{op:'eq',path:['kind'],value:'frontend'}`、ne、exists。所有条件独立判定，可以 fan-out；路径只读自有 JSON 属性，无 eval。all_success 要求每条边成功；all_done 允许失败且至少一条选中；none_failed_min_one_success 无失败且至少一条成功。全未选中的分支保持跳过。

审批节点 `{id:'review',kind:'approval'}` 不执行注册函数、不占普通执行槽。执行到等待状态后，用 `engine.approve(runId,'review',{approved:true,output:{comment:'同意'}})` 再 `await engine.resume(runId)`；相同决定重复提交不修改状态，冲突决定拒绝。暂停只阻止新节点领取，完成当前节点到达安全边界后恢复；取消会向运行节点发 AbortSignal。若非幂等节点被取消后返回错误，其效果无法确定，进入 uncertain 而非声称撤销。

## SQLite 与可靠性（Phase 4a）

```ts
import { SQLiteStore, WorkflowEngine, ExecutorRegistry } from './src/index.ts'
const store = new SQLiteStore('./data/workflow.sqlite')
const registry = new ExecutorRegistry().register('mock', ({ input }) => input)
const engine = new WorkflowEngine(registry, {store})
const id = engine.createRun({id:'demo',nodes:[{id:'task',executor:'mock',idempotent:true,retry:{maxAttempts:3,initialDelayMs:100},timeoutMs:5000}],edges:[]}, {message:'hello'})
console.log(await engine.execute(id))
console.log(store.events(id))
store.close()
```

`maxAttempts` 含首次；重试退避不占执行槽。只有显式声明 idempotent（需要真实外部幂等语义）或执行器抛出 `RetryableError` 明确副作用尚未发生时自动重试。若响应丢失、无法确认外部效果，执行器应抛出 `UncertainExecutionError`；非幂等节点停在 uncertain。超时发送 AbortSignal，等待执行器协作退出，不能强制终止任意 JavaScript；非幂等超时失败同样停在 uncertain。已确认成功的结果仍保留。SQLite 中定义快照、节点、尝试及事件同事务提交，单活调度器 PID 所有权验证。成功/审批状态可关闭并重新打开数据库恢复；下一阶段验证真实进程崩溃后的不确定结果和重启。
