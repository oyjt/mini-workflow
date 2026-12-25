# mini-workflow

一个轻量、可持久化、可恢复的 DAG 工作流编排引擎，面向学习及 Agent 工作流技术验证。

[源码调研](docs/research.md) · [架构设计](docs/architecture.md)

Node.js >=22.18.0 + TypeScript + pnpm + Zod + node:sqlite，单包模块化，不依赖第三方工作流框架。本地开发版本由 `.nvmrc` 固定为 22.23.2（兼容测试，非生产安全推荐版本），生产和长期使用请升级至当前 Node.js 安全修复版（22.x >=22.24.0）。详见 [Node.js 与 SQLite 兼容性](docs/node-runtime.md)。当前 v0.5.0 实现全部五个阶段的核心能力，包含真实进程恢复及 Agent 研发流程示例。能力以实际测试与源码为准。

## 快速开始

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm example:sequential
pnpm example:parallel
pnpm example:conditional
pnpm example:approval
pnpm example:recovery
pnpm example:coding
pnpm example:ai-sdk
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

Phase 3 默认使用 MemoryStore：节点状态与快照同步提交给内存存储，不声称进程重启可恢复。三种汇合规则、条件路由、人工审批、暂停/恢复、协作式取消已接入。Phase 4 已接入 SQLite、重试、超时、实际进程中断恢复与未知副作用人工核实。

条件边以来源节点输出为根，支持 `{op:'eq',path:['kind'],value:'frontend'}`、ne、exists。所有条件独立判定，可以 fan-out；路径只读自有 JSON 属性，无 eval。all_success 要求每条边成功；all_done 允许失败且至少一条选中；none_failed_min_one_success 无失败且至少一条成功。全未选中的分支保持跳过。

审批节点 `{id:'review',kind:'approval'}` 不执行注册函数、不占普通执行槽。执行到等待状态后，用 `engine.approve(runId,'review',{approved:true,output:{comment:'同意'}})` 再 `await engine.resume(runId)`；相同决定重复提交不修改状态，冲突决定拒绝。暂停只阻止新节点领取，完成当前节点到达安全边界后恢复；取消会向运行节点发 AbortSignal。若非幂等节点被取消后返回错误，其效果无法确定，进入 uncertain 而非声称撤销。

## SQLite 与可靠性（Phase 4）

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

`maxAttempts` 含首次；重试退避不占执行槽。只有显式声明 idempotent（需要真实外部幂等语义）或执行器抛出 `RetryableError` 明确副作用尚未发生时自动重试。若响应丢失、无法确认外部效果，执行器应抛出 `UncertainExecutionError`；非幂等节点停在 uncertain。超时发送 AbortSignal，等待执行器协作退出，不能强制终止任意 JavaScript；非幂等超时失败同样停在 uncertain。已确认成功的结果仍保留。SQLite 中定义快照、节点、尝试及事件同事务提交，单活调度器 PID 所有权验证。成功/审批状态可关闭并重新打开数据库恢复；真实 SIGKILL 重启及人工核实已通过端到端子进程测试。

### 重启与人工核实

重新打开相同 SQLite 数据库并注册原执行器后，`engine.interruptedIds()` 返回上一 owner 遗留的 running 运行，逐一调用 `engine.recover(id)`，再根据状态调用 `engine.resume(id)`。已成功节点和审批决定保持原样；只有明确幂等且仍有预算的中断节点可自动重试，耗尽预算或非幂等未知效果进入 uncertain。用户必须实际核实外部记录后调用：

```ts
engine.reconcile(id, 'external', {
  action: 'succeeded', // 或 failed（error）、retry（显式授权一次重试）
  output: { receipt: 'verified' },
  reason: '已核对外部系统回执',
})
await engine.resume(id)
```

真实子进程测试在外部写入后、SQLite 结果提交前 SIGKILL：非幂等节点不重放，人工确认后才继续下游。幂等测试使用外部唯一键原子写入，重试使用相同 key；再次中断导致预算耗尽仍进入 uncertain。另测审批决定已提交但尚未继续时 SIGKILL，重启重复审批仅保存一次。引擎无法证明任意外部系统 exactly-once；幂等键必须由外部系统真实支持。单 SQLite owner，不支持跨机器共享库；恢复时应注册相同名称且语义相容的执行器版本，定义快照不能冻结任意 JS 实现。

## 软件研发流程与 AI SDK 示例

`pnpm example:coding` 运行完整 Mock DAG：需求分析 → 技术设计 → 任务规划 → 前端/后端并行 → 代码审查 → 测试验收 → 人工审批 → 交付。示例不修改真实业务代码、不调用在线模型；默认模拟审批仅用于演示，真实应用必须由可信用户操作提供决定。

`pnpm example:ai-sdk` 使用真正的 Vercel AI SDK ToolLoopAgent 与其 MockLanguageModel，默认不需要真实模型密钥、不访问模型网络。只有显式 `pnpm example:ai-sdk --live` 且提供环境变量 AGENT_BASE_URL / AGENT_MODEL（需要时 AGENT_API_KEY）才调用 OpenAI Compatible 服务。AI SDK 是 devDependency，仅示例与集成测试导入，`src/` 核心无 AI SDK 依赖。

- [实现原理及验收清单](docs/implementation.md)
- [五个参考项目源码对比及后续 Agent Workbench 集成建议](docs/research.md)
- [架构与各阶段设计](docs/architecture.md)

**限制**：单进程、静态有向无环图、一个 SQLite 文件唯一活动调度器、协作式超时/取消。未实现可视化、HTTP 服务、分布式/Cron、多租户、运行中改图、通用有环图、完整事件溯源、真实 Sandbox。任意外部效果不能保证 exactly-once；非幂等未知结果需人工核实。Agent 示例是确定性 Mock，不代表实际模型质量。
