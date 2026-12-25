# mini-workflow

用于学习 DAG、调度、状态机、持久化和 AI 工作流编排的轻量级可视化工具。使用 TypeScript、Node.js、pnpm、Zod、node:sqlite、Hono、React、React Flow、Zustand、Tailwind CSS 与 AI SDK 7。保持单包，不引入完整第三方工作流引擎。

## 快速开始

```bash
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev
# http://127.0.0.1:5173
```

Node.js 最低功能兼容版本 22.18.0；开发兼容版本 22.23.2（.nvmrc），长期运行使用最新版安全补丁 LTS。无模型配置也可以编辑并运行普通 DAG 和离线示例。生产启动方式：

```bash
pnpm build
pnpm start
# http://127.0.0.1:3210
```

## AI 工作流

在 .env 配置自选 OpenAI Compatible 模型（API 基础地址包含正确的 /v1 路径）：

```dotenv
AI_MODEL=你的模型 ID
AI_BASE_URL=https://你的兼容 API/v1
AI_API_KEY=你的密钥
AI_STRUCTURED_OUTPUTS=true
```

也可仅配置 AI_MODEL=provider/model 与 AI_GATEWAY_API_KEY，使用 Vercel AI Gateway。生成工作流要求模型支持结构化输出；不支持 JSON Schema 而支持 JSON 模式时可尝试 AI_STRUCTURED_OUTPUTS=false。真实 Agent 调用需要模型支持所选择的工具能力。修改配置后重启服务。API Key 只存服务端，不写入工作流定义。

### 1. AI 生成、保存与编辑

在工作流列表点击「AI 生成」，描述流程，例如：

> 建立完整的软件开发工作流：需求分析、技术设计、任务规划、前端和后端并行、代码审查、测试验收、人工审批、交付说明。

真实 SDK generateText + Output.object 生成声明式结构；后端 Zod + Kahn DAG 校验、Dagre 布局，生成成功后保存为独立工作流并打开编辑器。生成时不会运行任何节点。使用节点库、拖拽、端口连线、选中连线后的 + 插入节点、属性面板、撤销重做和自动布局维护它。可保存、刷新、复制、导入导出 JSON。

### 2. 指定工作流执行任务

从示例模板创建「知识收集与文章总结」，也可以 AI 生成同类型工作流；在列表选定工作流点击「运行」，粘贴一篇公开文章 URL。实际执行路径：

```text
开始（用户 URL） → 网页阅读 → AI Agent（总结） → 结束（产物）
```

网页阅读提取静态 HTML 正文，Agent 接收工作流任务输入和直接前驱结果。运行详情查看真实输出、模型 token 使用量、工具调用标识、错误、审批和历史快照。无模型配置会明确拒绝运行真实 AI 工作流，不回退模拟。其他任务可以输入自然语言或 JSON。

### 3. 软件开发工作流

「软件开发工作流（真实 AI）」使用 Agent 节点生成需求、设计、前后端方案和代码建议、审查及测试方案，经人工确认后生成交付说明。它不修改仓库、不执行 Shell 或真实测试，输出不得假称完成实际开发。离线版本「软件研发 DAG（离线演示）」明确展示依赖、并发、条件分支及审批，不访问模型。

## 核心架构

```text
React Studio  → Hono REST / SSE
                     ↓
           WorkflowEngine → ExecutorRegistry
               ↓               ↓
        Graph / Scheduler    真实 AI SDK Agent / 网页阅读 / 教学节点
        FSM / Router         (仅 server 层)
               ↓
           node:sqlite
```

Core 不依赖 React、Hono、AI SDK；执行器以名称注册。所有图保持静态无环，完成驱动调度，独立慢任务不阻塞已满足依赖的下游；三个 Join Rule；Node/Run FSM；SQLite 原子领取与结果、事件，重启可恢复成功结果，未知外部效果人工核实；实时 SSE 历史补齐。单个运行的并发上限并非全局上限。

## 安全与限制

- 本地受信任工具，默认只监听 127.0.0.1。没有公网认证、分布式 worker、子工作流、通用循环图或任意表达式。
- 网页阅读仅标准端口 HTTP(S)、公网 DNS/IP，固定解析结果；跳转重新验证，拒绝本机/内网/保留地址、URL 凭据，最多 3 次跳转、1 MB 响应、32,000 字正文、20 秒请求。动态 JS、登录、反爬和非 UTF-8 页面可能无法读取。
- 网页的正文、模型输入均仅作为数据；Agent 无 Shell、文件系统和外部写权限。可选只读工具仅访问用户输入的 URL。不要粘贴敏感网站凭据、内网地址或私人数据。
- 真实 Agent 使用 ToolLoopAgent，最多 8 步、输出限制，禁自动重试，避免重复计费；取消/超时协作退出，迟到结果不激活下游。外部副作用不保证 exactly-once。
- v0.6 定义格式对真实 Agent 与离线演示做明确区分，不维护旧模拟 Agent 的历史兼容。旧 SQLite 文件不自动迁移或删除；默认使用新的 .studio/workflows-v06.sqlite，旧资料保留不动；可通过 STUDIO_DB 指定新的数据库。

## 开发与学习

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
pnpm example:sequential
pnpm example:parallel
pnpm example:conditional
pnpm example:approval
pnpm example:recovery
pnpm example:coding
pnpm example:ai-sdk
```

examples 目录提供离线教学示例。tests 中关键算法、真实 SQLite 进程恢复及真实 AI SDK 模拟模型/浏览器测试可离线运行，不调用付费模型 API。

- [DESIGN.md](DESIGN.md)：核心架构和 AI 生成设计
- [docs/architecture.md](docs/architecture.md)：DAG、FSM、汇合、恢复
- [docs/implementation.md](docs/implementation.md)：实现及核心验收
- [docs/research.md](docs/research.md)：参考源码分析
- [docs/visual-editor-architecture.md](docs/visual-editor-architecture.md)：画布适配与 SSE
- [docs/node-runtime.md](docs/node-runtime.md)：Node/SQLite 兼容性
- [AGENTS.md](AGENTS.md)：开发约定

MIT License
