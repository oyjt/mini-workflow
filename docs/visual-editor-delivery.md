# Workflow Studio 可视化分支交付报告

## 1. 范围及状态

仅 `oyjt/mini-workflow` 的 `visual-editor` 分支；从 `main` 的 `963a3dfbdf01ed1bd63c77111e20f112eaeff22a` 创建，未合并主分支，未接入或修改其他项目。保留 60 项原 Core 测试及 CLI 示例；Core 仅增加不可变 metadata、真实 attempt 输入/路由事件和一项条件边上游输入修复，没有重写调度器。

- Phase 0：九个仓库源码、真实 SHA、依赖 peer 和 Capability Audit；原 60 项测试通过。
- Phase 1：React、Vite、Tailwind v4、Hono、shadcn Button、主题与入口；62 项。
- Phase 2：七类节点、React Flow 受控图、双向 Adapter、DAG/端口校验、AI Elements Canvas；66 项。
- Phase 3：SQLite 模板 CRUD、布局、导入导出、版本冲突、运行冻结快照；69 项。
- Phase 4：真实引擎、SSE、审批、暂停取消恢复、运行历史/详情，实际路由与日志；73 项。
- Phase 5：50 条有界快照历史、拖拽合并、复制粘贴、快捷键、Dagre、面板、Prompt 变量及 shadcn Dialog；76 项。
- Phase 6：七个 JSON 示例与可视化模板库、软件研发 Agent 的成功和失败分支；84 项。
- Phase 7：真实 Hono 进程 SIGKILL 恢复、Playwright 实际浏览器、CI、文档与截图；85 项单元/集成测试。

## 2. 最终技术栈（锁定版本）

|依赖|版本|
|---|---|
|Node.js / pnpm|24 LTS / 11.25.0|
|TypeScript / Zod|6.0.3 / 4.6.7|
|React / React DOM|19.3.1|
|Vite / React plugin|8.4.6 / 6.4.0|
|@xyflow/react / Zustand|13.1.0 / 5.1.1|
|Tailwind CSS / Tailwind Vite|4.3.5|
|React Router DOM / Lucide React|7.18.8 / 1.96.0|
|Dagre / react-resizable-panels|3.1.5 / 4.28.1|
|Hono / @hono/node-server|5.0.5 / 2.2.0|
|Radix UI / cva / clsx / tailwind-merge|1.9.1 / 0.7.1 / 2.1.1 / 3.7.3|
|Vitest / Playwright|4.1.12 / 1.66.1|
|oxlint / oxfmt|1.99.0 / 0.84.0|
|SQLite|Node 原生 node:sqlite|
|AI SDK（原独立示例 devDependency）|ai 7.1.20 / OpenAI Compatible 3.0.112|

在锁文件中锁定依赖，不增加 Vue、Next.js、ORM、Redis、Monorepo。完整版本及 peer 见 [调研报告](visual-editor-research.md)。

## 3. 源码及 AI Elements 审计

真实查阅 xyflow、ai-elements、shadcn/ui、LoopForge、Dify、n8n、Flowise、Langflow、Dagu 的源码，逐个源码 SHA/路径/机制/选用策略见 [visual-editor-research.md](visual-editor-research.md)。AI Elements 官方已宣布迁移至 shadcn/ui；正确旧 registry Canvas 已实际取得 200，并按 MIT 保留许可证。直接复用：Button、Dialog、Canvas（必要的泛型及主题背景调整）、XYFlow Background/Controls/MiniMap/Handle、Dagre、react-resizable-panels。Node 多 Handle 与条件/状态、领域 Adapter、领域 Store、事件流及 SQLite 模板存储是业务需求，不能由视觉包装替代。Tool、Reasoning、Message、Conversation、Code Block、Task、Plan、Prompt Input 已逐个审计；当前并非真实对话/工具消息，采用真实 JSON/任务事件，避免带入无用 Streamdown/Shiki 或伪造推理。

## 4. 架构

```text
web/src (React + XYFlow + Zustand)
  components/ui, components/ai-elements, components/workflow
  nodes, stores, api, hooks, lib, pages
       ⇅ REST / SSE
server (Hono) routes / executors / service / storage
       ⇅ Core API
src (Graph, Scheduler, FSM, Router, Executor, Recovery, SQLite)
studio (shared browser-safe Document/Schema/Example)
tests (core + server + web + e2e)
examples/studio (7 importable JSON)
```

[架构与运行原理](visual-editor-architecture.md) 包括 API、持久化 cursor、事件竞态、权限边界与恢复。保存和运行均验证 DAG，禁止非法定义、重复边、循环、未知端口、未知执行器。历史快照包含 Definition/Layout/metadata；事件仅观察，不作为完整事件溯源。

## 5. 启动与验收

```bash
git clone -b visual-editor https://github.com/oyjt/mini-workflow.git
cd mini-workflow
pnpm install --frozen-lockfile
pnpm dev
# http://127.0.0.1:5173
pnpm build && pnpm start
# http://127.0.0.1:3210
```

真实运行：`pnpm lint`、`pnpm typecheck`、`pnpm test`（19 files / 85 tests）、`pnpm build`、`pnpm test:e2e`。Playwright 在真实 Chromium 158 上验证生产 Hono 服务，3 个端到端测试包含：

- 拖拽新增、连线、重复连接拒绝、删除和真实 Handle 重连、撤销/重做、自动布局、属性、保存刷新、JSON 下载导入。
- 研发示例真实执行、并行汇合、等待审批、刷新恢复、SSE 断网重连、人工批准、未选中分支跳过、冻结快照不随模板修改。
- 暂停、恢复、取消、Light/Dark/System 主题。

Core/API 测试覆盖 DAG 循环和状态机、Join、并行上限、非全局屏障调度、Retry/Timeout/AbortSignal、版本冲突、持久化 SSE cursor、订阅竞态、重复审批、不可变快照、真实 Hono SIGKILL 进程重启恢复。原 Core 真实外部副作用提交前崩溃测试仍通过：非幂等未知操作不会自动重放，成功节点只执行一次。测试环境 Playwright CDN 不可用，因此本地使用 npm 分发的 Chromium 可执行文件；CI 使用官方 Playwright install，项目未额外依赖该二进制。Vite 的上游 react-compiler-runtime module directive 提示不影响构建或实际浏览器行为。

## 6. 截图（真实浏览器）

- [工作流编辑器](screenshots/01-editor.png)
- [人工审批与真实分支路径](screenshots/02-approval.png)
- [完成状态、日志和产物](screenshots/03-run-complete.png)
- [深色主题](screenshots/04-dark.png)

## 7. 已知限制与集成建议

- 单进程本地调度器；未实现身份验证/多租户、协同编辑、分布式执行、复杂循环。有副作用外部操作不能天然 exactly-once。
- 默认受限 Script 只执行纯 JSON 操作；模拟 Agent 不访问真实模型、Shell 或工具。真实模型可延续原 `examples/ai-sdk-executor.ts`，按需要添加独立执行器和权限审批，不引入 Core 依赖。
- 运行中快照为静态 DAG，不动态修改；崩溃恢复到暂停或待核实边界，需明确恢复；失败终态不直接改写历史。自动重试依据 Retry Policy，人工授权仅面向不确定节点。
- 普通条件允许安全 eq/ne/exists；显式 Condition 节点用 true/false result；目前输入输出为 JSON，不提供复杂类型转换/动态插件或图子流程。不声称用户输入的任意脚本可安全隔离。
- 历史编辑为最多 50 个全量快照，面向本地中小图；没有大型图协作及增量绘制优化。移动端可以访问模板与运行历史，编辑器优先桌面开发者使用。

未来集成 agent-workbench：保留其官方 AI SDK Agent/Workflow 能力；仅当需要声明式 DAG、图编排、静态条件路由/Join 时抽取 Core schema、Graph/Engine API 与 Studio Adapter。真实 Agent 可实现 NodeExecutor，传入 input/upstream/AbortSignal/idempotencyKey，审批和工具权限仍由各自明确边界处理。无需将整套 Studio 和 Agent Harness 强耦合。

开发入口亦实测：`pnpm dev` 的 Vite 5173 页面、Hono 3210、同源代理 `/api/health` 均正常。
