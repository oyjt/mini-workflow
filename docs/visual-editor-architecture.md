# Workflow Studio 架构

React + XYFlow / REST + SSE / Hono / 原有 mini-workflow Core / SQLite，单包部署，主分支包含 Core 与 Studio。浏览器只导入 core schema、type 和 graph 纯算法，不导入 node:sqlite、node:util 或入口 barrel。

- Document = 原始 definition + layout（坐标、viewport）+ 节点 UI 元数据（名称、类型、端口方向仅作用户体验）+ 模板名称、版本。保存时校验完整 Zod 与 Kahn DAG；版本乐观锁。Start、End、Condition 使用无副作用注册执行器；Approval 保持原生 kind。Condition 的 true/false handle 对应 core when 等值比较，非 eval；其他边的既有 when 不被丢弃。Script 第一版仅受限纯数据操作；真实 AI Agent 使用服务端 AI SDK，离线演示独立标记；不启动任意 Shell。
- SQLite 存储模板与运行 UI 冻结快照；运行记录直接由原 SQLiteStore 原子创建、事件和状态机维护。运行开始前验证注册执行器。运行历史不依赖模板后续修改或删除。
- Editor store 单一受控 nodes/edges，快照历史不含测量/选择/运行状态；保存仅提交领域与布局。Run store 独立；持久化递增事件 ID 与 SSE cursor，连接补齐历史及增量，不根据时间猜进度。以权威运行快照校正状态。重启仅通过 core recover/reconcile，未知非幂等副作用阻止自动重放。
- Hono 默认 loopback；Host、Origin、JSON content type 校验，拒绝跨站写入；所有参数、模板 and input Zod 校验。开发 Vite 代理；生产 Hono 同源静态资源与 SPA。
- 仅真实事件/产物展示日志。节点运行快照与编辑历史严格分离。阶段验收包括现有 core 测试、adapter/state/API 测试、浏览器编辑/运行/审批/刷新及 SSE 续传，最终验证生产入口。

实现阶段由 README 和测试更新具体接口及限制。

Phase 1：`pnpm dev` 启动 Vite 5173 与 Hono 3210；`pnpm build && pnpm start` 由 Hono 提供生产 SPA。React 19.3.1、Router 7.18.8、Vite 8.4.6、Tailwind 4.3.5 等已实际构建；62 项测试通过，生产健康接口与 SPA 路由通过，恶意 Origin 返回 403。主题支持 Light/Dark/System，后续阶段接入编辑和运行状态。

## 实际模块与执行协议

- `studio/document.ts`：跨端 Zod document/layout/meta schema、节点默认配置/端口、纯图校验；`studio/examples.ts` 离线及真实 AI 可移植模板。
- `web/src/lib/adapter.ts`：适配器只序列化 definition 与 layout，UI selection/dragging/measured/run status 不写回定义；`editor-store.ts` 使用 XYFlow 13.1 官方 Changeset.applyTo、addEdge/reconnectEdge；最多 50 条语义 Snapshot，连续拖拽只记一次。Dagre 批量布局，LR/TB 端口对应方向。
- `server/storage.ts` 继承原 SQLiteStore，共享一连接和事务，`studio_workflows` 表版本乐观锁。Core 的可选 immutable metadata 只保存 JSON，不理解 UI；运行模板/布局在 createRun 同事务写入，历史不受模板删除/更新影响。
- `server/executors.ts`：节点执行器白名单；无 Shell、文件或外部写权限，网页节点仅受限公网只读访问。Start 和 End 是真实可持久化的普通执行器，分别转交输入与汇总选中上游；Approval 为原生审批状态。Condition 用 Core conditionsMatch 生成 result 布尔值，true/false 源 Handle 精确对应 JSON when。修复原 Core 在汇合时误传未选中边的上游输出，真实 attempt input 与 route_selected 同事务记录。
- `server/service.ts` 只组织入口，状态转换仍由 WorkflowEngine。重启扫描 interruptedIds 调用 recover，暂停/取消/不确定保持原政策；幂等且有预算才允许恢复，人工核实需 reason。运行列表以及只读画布不修改模板。
- `server/routes/runs.ts`：持久化 workflow event ID、Last-Event-ID（也支持 after cursor），先订阅后从 SQLite 读取历史，提交后通知只唤醒；循环比较 generation 防止 replay/subscribe/等待竞态，分批发送事件、权威 snapshot，关闭连接清理订阅。15 秒仅心跳/快照，不用来模拟进度。Run Store 校验 run ID、递增 cursor 去重；EventSource 原生断线重连。
- `web/src/pages`：模板列表、工作流画布、运行列表、只读运行详情；路由拆包 lazy load 画布，浏览器只导入纯 core 类型/schema/graph，不包含 node:sqlite。
- API：`GET/POST /api/workflows`，`GET/PUT/DELETE /api/workflows/:id`（版本校验），`POST /api/workflows/:id/validate`、`POST /api/workflows/:id/runs`；`GET /api/runs/summary`（分页摘要）、`GET /api/runs/latest`（已保存工作流最新摘要）、`GET /api/runs/:id`、`GET /api/runs/:id/events`，`POST /api/runs/:id/{pause,resume,cancel}`、`POST /api/runs/:id/nodes/:nodeId/{approve,reconcile}`。运行关联使用 `GET /api/runs/:id/lineage`；不再提供全量运行列表或重复子版本列表。所有修改接口 JSON、Zod 校验，Host/Origin 校验以及 2MB body limit。

## v0.6 AI 功能

- `server/ai.ts`：服务端配置 AI SDK v7 provider；结构化生成、Zod/DAG 校验与 Dagre 布局，不执行生成的节点；真实 ToolLoopAgent 只读工具。
- `server/webpage.ts`：受限 HTTP(S) 正文提取、DNS 地址固定及跳转验证。
- `POST /api/workflows/generate` 返回尚未保存的草稿，前端显式操作保存后进入编辑器；`GET /api/ai/status` 仅返回是否配置，不泄露密钥或地址。
- 使用任务/URL/JSON 通用运行弹窗，运行结果展示真实 Agent 文本与 usage，离线教学节点与真实 Agent 分开。选中边后插入节点，一次撤销恢复。

## Agent 编排与 Verify

角色、技能、服务端模型选项和系统提示词由 Agent 配置管理；验收节点作为普通 DAG 执行器，业务失败详情持久化到节点及尝试记录，不进入成功依赖。模型按可信模板细化指令。详见 [Agent 编排增量设计与源码审查](agent-orchestration.md)。

- 核实接口要求当前节点的 `expectedAttempt`；可显式传 `continueRun: true` 请求安全继续。过期执行次数拒绝（409），重复决定不重新启动，其他未确认、现存人工审批、主动暂停和取消均不自动越过。
