# 架构与执行语义

单包 TypeScript。声明式定义、JSON 值经 Zod 校验，节点 executor 只按注册名引用，不把函数写入快照。

- graph：邻接表、入/出边索引、Kahn 拓扑排序，拒绝非法节点/边、空图、重复、环。
- state/scheduler：纯状态迁移和依赖判断；Ready Queue 去重，节点完成即释放并发槽并检查下游，不等待无关慢任务。
- router：边条件读取来源 JSON 输出的自有属性，安全 eq/ne/exists 规则，无 eval。可选多个分支，未选边跳过并传播。
- executor：按名称注册函数；执行上下文含 workflow input、直接上游输出、node config、run/node/attempt ID、稳定幂等键与 AbortSignal。
- storage：原生 SQLite，定义快照、run、node、attempt、event、审批决定事务写入；原子领取节点。模板修改不影响已启动 run。
- recovery：成功节点不重跑。进程崩溃后的未知 non-idempotent 节点进入 uncertain 等人工核实；明确 idempotent 的节点在预算内使用稳定幂等键重试。仅单进程调度器。

## 状态

pending → ready → running → succeeded/failed/retry_wait/uncertain/cancelled。审批节点 ready → waiting_approval，唯一决定成功后 succeeded 或失败。retry_wait 到期回 ready。uncertain 必须人工确认。skip 从 pending 或 ready 终结。

暂停阻止领取新任务，运行中任务正常到安全边界；取消持久化并传 AbortSignal，未领取任务取消。超时/取消是协作式中断，无法强制终止任意 JavaScript 或证明外部副作用撤销。

## 汇合语义

所有入边均需判定。来源成功时测试条件，未匹配/来源跳过记 skip；来源失败/取消保守记失败。根节点直接就绪。

- all_success：所有入边均成功；失败或 skip 导致跳过。
- all_done：均已判定且至少一条选中（成功/失败）；全未选仍跳过。
- none_failed_min_one_success：无失败且至少一条成功；允许未选分支跳过。

失败节点仍保留失败，all_done 可清理但不把整体失败隐式转换成成功。

## Phase 2：依赖驱动执行器

`WorkflowEngine.createRun` 创建独立定义和输入快照，验证所有 executor 已注册。执行先原子转换 run → running，依赖索引初始化 FIFO ReadyQueue（Set 去重），每次领取把 ready → running 并自增 attempts。每个执行器只读取独立 workflow input / direct upstream output，返回 JSON，错误转换为 failed。

执行完成写入 completion queue 并唤醒调度器，释放一个并发槽、写入结果、只检查当前节点的 dependents（跳过时递归传播）。因此不需要全图分层或全局 Promise.all。竞争完成通过状态和队列去重防止重复领取。最大并发为每个运行的上限，工作流整体失败不阻塞无关分支。内存存储提供同步 create/read/update 事务边界和复制快照；后续 SQLite 实现复用契约。Phase 2 TDD 覆盖真实异步菱形、并发上限、慢节点不阻塞其他下游、失败传播与非法迁移。
