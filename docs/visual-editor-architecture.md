# Workflow Studio 架构

React + XYFlow / REST + SSE / Hono / 原有 mini-workflow Core / SQLite，单包部署；`visual-editor` 独立分支。浏览器只导入 core schema、type 和 graph 纯算法，不导入 node:sqlite、node:util 或入口 barrel。

- Document = 原始 definition + layout（坐标、viewport）+ 节点 UI 元数据（名称、类型、端口方向仅作用户体验）+ 模板名称、版本。保存时校验完整 Zod 与 Kahn DAG；版本乐观锁。Start、End、Condition 使用无副作用注册执行器；Approval 保持原生 kind。Condition 的 true/false handle 对应 core when 等值比较，非 eval；其他边的既有 when 不被丢弃。Script 第一版仅受限纯数据操作；Agent 默认模拟、明确标记，不启动任意 shell。
- SQLite 存储模板与运行 UI 冻结快照；运行记录直接由原 SQLiteStore 原子创建、事件和状态机维护。运行开始前验证注册执行器。运行历史不依赖模板后续修改或删除。
- Editor store 单一受控 nodes/edges，快照历史不含测量/选择/运行状态；保存仅提交领域与布局。Run store 独立；持久化递增事件 ID 与 SSE cursor，连接补齐历史及增量，不根据时间猜进度。以权威运行快照校正状态。重启仅通过 core recover/reconcile，未知非幂等副作用阻止自动重放。
- Hono 默认 loopback；Host、Origin、JSON content type 校验，拒绝跨站写入；所有参数、模板 and input Zod 校验。开发 Vite 代理；生产 Hono 同源静态资源与 SPA。
- 仅真实事件/产物展示日志。节点运行快照与编辑历史严格分离。阶段验收包括现有 core 测试、adapter/state/API 测试、浏览器编辑/运行/审批/刷新及 SSE 续传，最终验证生产入口。

实现阶段由 README 和测试更新具体接口及限制。

Phase 1：`pnpm dev` 启动 Vite 5173 与 Hono 3210；`pnpm build && pnpm start` 由 Hono 提供生产 SPA。React 19.3.1、Router 7.18.8、Vite 8.4.6、Tailwind 4.3.5 等已实际构建；62 项测试通过，生产健康接口与 SPA 路由通过，恶意 Origin 返回 403。主题支持 Light/Dark/System，后续阶段接入编辑和运行状态。
