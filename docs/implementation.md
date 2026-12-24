# 实现原理与验收

## 从定义到调度

1. `workflowSchema` 校验声明式输入；`compileGraph` 保留节点 ID、执行器名和条件边，并构建节点 Map、入边/出边索引。Kahn 算法扫描零入度节点，若最终输出节点数量不等于定义数量，即有环。图编译 O(V+E)；单运行有上限，不接受动态添加边。
2. `createRun` 校验已注册执行器，生成独立运行 ID、定义快照及输入，初始节点均 pending。执行器只收到直接上游已成功的 JSON 输出、workflow input、config、run/node/attempt identity、AbortSignal。
3. `state.ts` 纯函数校验合法状态迁移；存储更新也通过 assertRunMutation 检查，禁止修改定义、终态、旧尝试、审批决定。队列以 Set 去重，领取前事务将 ready→running 并插入 NodeAttempt；只有在提交后才调用 executor。
4. `scheduler.ts` 与 `router.ts` 在所有依赖终结后计算入边状态（pending/success/failure/skip），然后按 Join Rule 判定 ready/skip/wait。源输出来自持久服务侧，JSON 条件不运行表达式。完成事件唤醒循环、释放一个槽并传播至直接下游，无无关慢任务全局屏障。审批挂起不占执行槽，决定提交同样唤醒。
5. `engine.ts` 调用注册执行器、将结果或错误写入存储。退避等待不占槽；调度器等待最早重试或动态控制/完成事件。每 run maxConcurrency 为 1–100；可并行多个 run，但不是跨 run 全局限流。暂停仅停止领取、运行中的任务到安全边界；取消传 AbortSignal，未领取任务取消。

## 持久化和恢复

`SQLiteStore` 使用原生 node:sqlite DatabaseSync，DB 内四张业务表：

| 表 | 职责 |
|---|---|
| workflow_runs | 定义快照、输入、状态、并发配置和控制标记 |
| node_runs | 节点状态、结果、人工审批决定、待重试时间、最后核实决定 |
| node_attempts | 每次真实领取的尝试、开始/完成时间、结果类别、稳定 key |
| workflow_events | 状态、尝试、审批、暂停/取消/核实的顺序观察记录 |

scheduler_owner 使用本机 PID/token；活动 PID 拒绝第二 owner，进程失效后新 owner 可取得数据库。BEGIN IMMEDIATE、WAL、synchronous FULL、外键、状态检查和原子事务使状态/尝试/事件一致。事件不是权威事件溯源；数据库快照为权威状态。MemoryStore 实现相同事务式契约，供无磁盘测试。同步 SQLite 面向轻量单机，不是高吞吐多节点系统。

正常失败，只有 idempotent 或显式 RetryableError（执行器证明副作用尚未发生）且未耗尽预算才退避重试。每次领取新 attempt，幂等 key 恒定为 runId:nodeId。真实目标服务必须实现幂等；step 记录无法与任意外部服务组成一个原子事务。

上一进程被杀时可能出现在领取后、调用前、执行中或副作用之后且结果未写入的任何窗口，无法知道哪种。recover 只允许 SQLite owner 启动时发现的遗留 running run；未提交的旧 attempt 保留 uncertain。非幂等未知节点、耗尽重试预算、取消中断节点停 uncertain。明确幂等且仍可安全重试则 retry_wait。人工 reconcile 必须记录理由，确认已成功的真实结果、失败或显式授权一次重试；不会改写旧 attempt。取消不能清除未知记录。

## 验收覆盖

| 需求 | 对应测试 |
|---|---|
| 正常顺序、菱形与依赖完成即时调度、并发上限、慢任务不阻塞 | engine.test.ts / scheduler.test.ts |
| 无效 DAG、循环、非法状态转换 | graph.test.ts / state.test.ts / storage.test.ts |
| 条件边、skip 传播、三种汇合 | router.test.ts / control.test.ts |
| 人工批准与拒绝、重复决定幂等、暂停/恢复、AbortSignal 取消 | control.test.ts / storage.test.ts |
| 真实 SQLite 重开、快照不漂移、尝试及事件唯一、事务回滚 | storage.test.ts |
| 失败重试、指数退避不占并发槽、预算、协作式超时、取消退避、未知外部效果 | retry.test.ts |
| 真实 SIGKILL 与独立 Node 进程重启；成功结果不重跑；非幂等外部 marker 不重放；人工核实；外部幂等键；预算耗尽；审批落盘后进程被杀；活 owner 拒绝 close/recover | recovery.test.ts / fixtures/crash-worker.ts |
| 软件研发 Mock DAG 和审核后交付 | coding-workflow.test.ts |
| 真 ToolLoopAgent + MockLanguageModelV4 工具循环，核心无 AI SDK | ai-sdk-executor.test.ts |

运行 `pnpm check`：oxlint、oxfmt 格式、严格 TypeScript、Vitest、声明与 JS 构建。所有示例默认完全离线，真实崩溃测试产生临时数据库和 marker 后清理。示例中的 mock 产物和审批不是真实研发结果或真实人类授权。

## 接入 agent-workbench 的建议

保持两个项目独立。当前 agent-workbench 使用官方 Vercel AI SDK ToolLoopAgent / WorkflowAgent，已经测试本地 workflow 恢复；不必为了静态 DAG 学习项目替换它。在有明确 DAG 编排需求时，可将这个仓库作为候选：
1. 保持 Agent runtime 不变，仅实现 mini-workflow NodeExecutor 适配器，将可信 task input、直接前驱产物和 signal 传给 SDK Agent，将结构化结果转成 JSON。先使用本仓库独立 SDK 示例验证工具调用，再用无副作用的现有 Agent 测试。
2. 对人工审批使用 mini-workflow 独立的 approval 节点；Agent 内工具审批仍沿用其可信审批与防重机制。不要把一个外层许可当成任意内层操作授权。
3. 明确两层持久化边界。调用外部工具需支持稳定幂等键或人工核实，避免 Agent loop 与外层节点同时盲目重试；记录 run/node/attempt identity 对齐日志。未知外部效果保持不自动重试。
4. 对比静态 DAG 即时唤醒和 Workflow SDK durable function 的适用性，验证并发、重启、取消、真实任务产物，不统一重写已经可用的官方能力。

本次没有修改任何已有 Agent 仓库；核心引擎不导入 AI SDK，AI SDK 仅 DevDependency 为独立示例/测试服务。
