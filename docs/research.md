# 五个工作流引擎的源码调研

调研日期：2026-12-24。实际浅克隆五个仓库 HEAD 并阅读下述固定提交中的核心函数；借鉴思想，不复制实现。

## Dagu：声明式 DAG 与完成事件

提交：[9f62d0e3b31a463284e46c257df62ba57d4e4046](https://github.com/dagucloud/dagu/tree/9f62d0e3b31a463284e46c257df62ba57d4e4046)。

- [internal/runtime/runner.go:514](https://github.com/dagucloud/dagu/blob/9f62d0e3b31a463284e46c257df62ba57d4e4046/internal/runtime/runner.go#L514) runGraphLoop：readyCh/doneCh、queued map 去重、running 与 maxActiveRuns 限流。领取时先置运行中，执行 goroutine 完成向 doneCh 发事件；无运行/就绪却有人工等待时返回控制，其他未终结情况检测死锁。
- [runner.go:800](https://github.com/dagucloud/dagu/blob/9f62d0e3b31a463284e46c257df62ba57d4e4046/internal/runtime/runner.go#L800) processCompletedNode 只检查 dependents，若下游因路由/失败/跳过而终结，继续传播，不等待同层其他任务。
- [runner.go:2038](https://github.com/dagucloud/dagu/blob/9f62d0e3b31a463284e46c257df62ba57d4e4046/internal/runtime/runner.go#L2038) isReady 区分成功、失败、跳过、拒绝、重试等待、人工等待；根据继续策略与路由决定是否执行。
- [internal/runtime/step_retry.go](https://github.com/dagucloud/dagu/blob/9f62d0e3b31a463284e46c257df62ba57d4e4046/internal/runtime/step_retry.go) StepRetryRequest 带 attempt/failure identity，确认仍匹配当前失败再接纳重试；[runner.go:2383](https://github.com/dagucloud/dagu/blob/9f62d0e3b31a463284e46c257df62ba57d4e4046/internal/runtime/runner.go#L2383) 判断重试资格。

借鉴依赖驱动 ready/done、并发上限和显式状态，不引入 Go channels、Cron、子 DAG 或分布式 worker。存储与重试机制并不能证明任意命令副作用安全。

## Tencent LoopForge：Agent 研发交付 DAG

提交：[8bea1b54723f2c113caff5ec3aee4d35bade285c](https://github.com/Tencent/LoopForge/tree/8bea1b54723f2c113caff5ec3aee4d35bade285c)。

- [internal/engine/workflow_graph.go:11](https://github.com/Tencent/LoopForge/blob/8bea1b54723f2c113caff5ec3aee4d35bade285c/internal/engine/workflow_graph.go#L11) readyNodes 只选 pending 且满足 readiness 的节点；workflowForRun 优先使用冻结 WorkflowSnapshot；validateWithStore 调用 domain.ValidateWorkflowDAG、节点/路由校验。
- [internal/engine/workflow_routing.go:319](https://github.com/Tencent/LoopForge/blob/8bea1b54723f2c113caff5ec3aee4d35bade285c/internal/engine/workflow_routing.go#L319) nodeReadiness 读取已保存 RouteDecision，计数 selected/skipped；none_failed_min_one_success 允许至少一条选中边成功，其他规则更严格；同文件角色指纹防止路由重跑时采用变更配置。
- [node_execute.go:213](https://github.com/Tencent/LoopForge/blob/8bea1b54723f2c113caff5ec3aee4d35bade285c/internal/engine/node_execute.go#L213) 调度 readyNodes，配合 [parallel_exec.go](https://github.com/Tencent/LoopForge/blob/8bea1b54723f2c113caff5ec3aee4d35bade285c/internal/engine/parallel_exec.go) 每 run/node 锁、attempt/cancel 执行登记。
- [run_recovery.go](https://github.com/Tencent/LoopForge/blob/8bea1b54723f2c113caff5ec3aee4d35bade285c/internal/engine/run_recovery.go) ownsRun/acquireLease 使用 generation 和过期时间；workspaceLost 阻断未提交代码随机器丢失后的错误恢复；RecoverInterruptedRuns 管理中断任务。

借鉴快照、路由、运行/尝试 ID、人工审批、未知效果阻断，不引入 lease 集群、Agent 业务专属环境。

## Mastra：组合式工作流

提交：[0ffd78993e7d81515be83002bb4f62ee43cc17a3](https://github.com/mastra-ai/mastra/tree/0ffd78993e7d81515be83002bb4f62ee43cc17a3)。

- [packages/core/src/workflows/execution-engine.ts:95](https://github.com/mastra-ai/mastra/blob/0ffd78993e7d81515be83002bb4f62ee43cc17a3/packages/core/src/workflows/execution-engine.ts#L95) 抽象 ExecutionEngine；[default.ts:113](https://github.com/mastra-ai/mastra/blob/0ffd78993e7d81515be83002bb4f62ee43cc17a3/packages/core/src/workflows/default.ts#L113) DefaultExecutionEngine 执行、重试、状态，serializeSnapshotWrite 以 run 为单位串行保存快照防止并发覆盖。
- [handlers/control-flow.ts:161](https://github.com/mastra-ai/mastra/blob/0ffd78993e7d81515be83002bb4f62ee43cc17a3/packages/core/src/workflows/handlers/control-flow.ts#L161) executeParallel、executeConditional 管理组合式并行和条件分支并归并 StepResult；使用 Promise.all 是明确组合边界的合适选择，不适合任意 DAG 的全局屏障。suspend/resume payload 和路径使人工挂起可恢复。
- [default.ts:536](https://github.com/mastra-ai/mastra/blob/0ffd78993e7d81515be83002bb4f62ee43cc17a3/packages/core/src/workflows/default.ts#L536) executeStepWithRetry 处理有界重试，AbortSignal 已终止不开始新尝试。
- [run-storage.ts](https://github.com/mastra-ai/mastra/blob/0ffd78993e7d81515be83002bb4f62ee43cc17a3/packages/core/src/workflows/run-storage.ts) createRunStorage 区分存储版本、加载和提交执行快照，新版按步骤与 header/state 重建 snapshot。

借鉴执行器接口、类型校验、持久快照、人机 suspend/resume，避免复杂 builder 与通用版本适配。

## Vercel Workflow：durable function/step

提交：[ae9b02952959278fa7a11fd0e5983bf066b80df7](https://github.com/vercel/workflow/tree/ae9b02952959278fa7a11fd0e5983bf066b80df7)。

- [packages/world-local/src/index.ts:89](https://github.com/vercel/workflow/blob/ae9b02952959278fa7a11fd0e5983bf066b80df7/packages/world-local/src/index.ts#L89) createWorld 组合存储及 queue；start 按 tag 恢复活动 run，调用 reenqueueActiveRuns。它是编译后的 durable workflow/step，而非用户静态 DAG。
- [orphaned-steps.ts:59](https://github.com/vercel/workflow/blob/ae9b02952959278fa7a11fd0e5983bf066b80df7/packages/world-local/src/orphaned-steps.ts#L59) releaseOrphanedSteps 将失去所有权的运行步骤写 step_retrying；若期间已终结则 EntityConflictError 防止释放。内部恢复不证明外部写入 exactly-once。
- [storage/steps-storage.ts](https://github.com/vercel/workflow/blob/ae9b02952959278fa7a11fd0e5983bf066b80df7/packages/world-local/src/storage/steps-storage.ts) 与 [packages/core/src/runtime/resume-hook.ts:414](https://github.com/vercel/workflow/blob/ae9b02952959278fa7a11fd0e5983bf066b80df7/packages/core/src/runtime/resume-hook.ts#L414) 分开步骤存储和 hook 恢复；通过 World 恢复而非客户端自行构造历史。

借鉴持久化边界、步骤 identity、人工决定先落盘。避免照搬编译器、事件重放 VM、队列、云运行环境。

## LangGraph.js：Pregel 状态图

提交：[bb9e12c706d215198d4d77c400da400bc737f8e7](https://github.com/langchain-ai/langgraphjs/tree/bb9e12c706d215198d4d77c400da400bc737f8e7)。

- [libs/langgraph-core/src/graph/graph.ts:440](https://github.com/langchain-ai/langgraphjs/blob/bb9e12c706d215198d4d77c400da400bc737f8e7/libs/langgraph-core/src/graph/graph.ts#L440) addConditionalEdges 声明分支，Graph 编译至 channel/step 运行图。
- [pregel/runner.ts:312](https://github.com/langchain-ai/langgraphjs/blob/bb9e12c706d215198d4d77c400da400bc737f8e7/libs/langgraph-core/src/pregel/runner.ts#L312) _executeTasksWithRetry 以 executingTasksMap/maxConcurrency 限流，逐个产生 settled task；[pregel/loop.ts:1365](https://github.com/langchain-ai/langgraphjs/blob/bb9e12c706d215198d4d77c400da400bc737f8e7/libs/langgraph-core/src/pregel/loop.ts#L1365) 在 superstep tasks 全有 writes 后 applyWrites 推进 checkpoint。这种 superstep 屏障并非本项目的 DAG 依赖驱动。
- [pregel/loop.ts:2573](https://github.com/langchain-ai/langgraphjs/blob/bb9e12c706d215198d4d77c400da400bc737f8e7/libs/langgraph-core/src/pregel/loop.ts#L2573) 待处理 interrupt ID，拒绝未知/消费过的恢复；[pregel/retry.ts](https://github.com/langchain-ai/langgraphjs/blob/bb9e12c706d215198d4d77c400da400bc737f8e7/libs/langgraph-core/src/pregel/retry.ts) per-attempt timeout、指数退避、取消后不再重试、节点从首行重跑。
- [libs/checkpoint-sqlite/src/index.ts:190](https://github.com/langchain-ai/langgraphjs/blob/bb9e12c706d215198d4d77c400da400bc737f8e7/libs/checkpoint-sqlite/src/index.ts#L190) checkpoints 以 thread/namespace/checkpoint 作键，writes 另含 task/idx；put/putWrites 分开保存完成任务写入与 checkpoint 并恢复，可复用已完成结果但不是外部事务。

借鉴有界并发、已完成结果复用、可识别审批中断、事务思想。不引入有环图、channel reducer、完整 Pregel。

## 对照与决策

| | Dagu | LoopForge | Mastra | Vercel Workflow | LangGraph.js | mini-workflow |
|---|---|---|---|---|---|---|
| 模型 | DAG ready/done | Agent DAG | 组合/事件引擎 | durable function | Pregel | 静态 DAG |
| 路由 | 依赖状态 | route decision | conditional/parallel | 程序控制流 | conditional edges | JSON 条件边 |
| 并发 | active 上限 | node 锁 | 组合边界 | World queue | superstep | 完成驱动 + 上限 |
| 持久化 | run/attempt | snapshot/generation | snapshot/step | World/hooks | checkpoint/writes | SQLite snapshot/attempt/event |
| 未知副作用 | 业务判断 | 工作区丢失阻断 | 业务幂等 | step 恢复非 exactly-once | checkpoint 非外部事务 | uncertain 人工核实 |

Agent Workbench 后续可通过独立 NodeExecutor 适配已经验证的 ToolLoopAgent 或 CLI 服务，传递可信审批、AbortSignal、稳定幂等键、结构化输出。不应仅因存在 mini-workflow 就替换已经验证的官方 Workflow；静态 DAG、不同 Join Rule 和依赖即时唤醒有明确需求时才进行 A/B 验证。
