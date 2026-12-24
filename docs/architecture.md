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

## Phase 3：安全路由与人机控制

router 将成功来源的 JSON 输出与边规则比较。eq/ne 使用深层 JSON 相等，exists 判断自有路径（null 也存在），缺失路径不会命中 ne，禁止原型名称。已跳过来源使出边 skip；失败/取消来源保守标记 failure。按 run 的冻结定义和持久节点输出重新判定，无任意动态表达式。

调度器在每次完成/审批事件后检查直接下游，条件不匹配的 skip 递归传播。三种 Join Rule 等所有入边有结果后计算；all_done 并不掩盖真实失败。人工审批节点不调用 NodeExecutor、不占执行并发槽，状态 waiting_approval；决定以节点 approval 记录保存，重复相同决定不修改记录，冲突拒绝。正在运行时批准直接唤醒调度器，空闲时执行 resume。pauseRequested 阻止领取新任务，cancelRequested 标记未领取节点取消并将 AbortSignal 传递已领取节点；协作式取消不能保证强制终止代码，也不撤销外部操作。非幂等被取消后报错的节点进入 uncertain，后续通过 Phase 4 对账。真实单进程测试覆盖这些边界。

## Phase 4a：SQLite、尝试和重试/超时

`SQLiteStore` 实现同一 RunStore 同步原子接口。真实四张业务表 workflow_runs（冻结 definition_json + header）、node_runs、node_attempts、workflow_events；以 BEGIN IMMEDIATE、WAL、外键、busy_timeout、synchronous FULL 保证一次本地事务的状态和事件一致。数据库新建限制文件权限；scheduler_owner 记录 PID/token，活 PID 阻止第二调度器，关闭时检查是否仍有活动 run。内存与 SQLite 都检查状态机、快照不变、尝试单调及审批决定不可修改；事件是观察记录而非完整事件溯源。

领取时原子记录 running/NodeAttempt 以及稳定幂等键；完成时校验尝试编号并结束记录，再将成功结果/失败/退避状态提交。状态变化和 attempt 开始/结束、审批、暂停、取消均生成事件。同一审批重复提交不变更状态/事件。重试预算含首次，失败后指数退避至上限，定时器与完成/控制事件竞争唤醒；retry_wait 不占执行槽。实际超时通过 AbortController 发出 TimeoutError 并等待函数结算，非幂等未知效果进入 uncertain。正常错误默认不重试非幂等任务；明确 idempotent 或 RetryableError 才可自动重试。SQLite store 只允许启动时发现的上一 owner 遗留运行进入专门恢复事务。Phase 4b 实现公开恢复/核实 API 与真实 SIGKILL 测试。

## Phase 4b：进程恢复和外部副作用核实

独占 SQLite owner 初始化时捕获上一次进程遗留的 running 运行 ID；recover 仅允许恢复这批 ID，活调度器不能关闭数据库、也不能重新标记活运行。对每个未完成 attempt，记录旧尝试 uncertain 并保留历史。未请求取消、明确幂等、仍有预算则转 retry_wait（稳定 key 与退避），否则 node/run uncertain；已成功节点不修改。可恢复运行转 paused，再显式 resume；取消遇到未知效果仍保留 uncertain。人工 reconcile 记录 action、reason、attempt 和决定时间，允许确认成功输出、失败原因或明确授权一次重试（取消后禁止再执行）；该人工动作不会改写旧 attempt。重复相同当前尝试决定为无操作。全部未知已核实后先到 paused，明确 resume，或者已经取消则 cancelled。

真实 Node 子进程使用 SIGKILL 覆盖：非幂等 marker 写后未提交，重启前置和 marker 各一次、人工确认后下游一次；外部具备唯一键的幂等写入，在重启尝试 2 时仍仅一份，第二次也崩溃则预算耗尽停 uncertain；审批决定提交后进程被杀，恢复不重复审批和交付。额外验证非幂等取消保持未知效果、活动 owner 不能被 reset/close。Local DB 只保证应用内事务，不能让一般远程服务具备通用 exactly-once。
