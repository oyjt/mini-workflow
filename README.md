# mini-workflow

用于学习 DAG、调度、状态机、持久化和 AI 工作流编排的轻量级可视化工具。使用 TypeScript、Node.js、pnpm、Zod、node:sqlite、Hono、React、React Flow、Zustand、Tailwind CSS 与 AI SDK 7。保持单包，不引入完整第三方工作流引擎。定位为小型、本地运行的学习项目，不是生产级自动化平台。

## 快速开始

```bash
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev
# http://127.0.0.1:5173
```

Node.js 最低功能兼容版本 22.18.0；开发兼容版本 22.23.2（.nvmrc），长期运行使用最新版安全补丁 LTS。无模型配置也可以编辑并运行普通 DAG。生产启动方式：

```bash
pnpm build
pnpm start
# http://127.0.0.1:3210
```

## AI 工作流

在 .env 配置支持 Anthropic Messages API 的模型（自定义 API 基础地址通常包含正确的 /v1 路径，不附加 /messages）：

```dotenv
AI_MODEL=你的模型 ID
AI_BASE_URL=https://你的中转站/v1
AI_API_KEY=你的密钥
```

应用只使用官方 `@ai-sdk/anthropic` 的 `createAnthropic(...)(model)` 和 AI SDK ToolLoopAgent。省略 AI_BASE_URL 使用官方默认端点；必须配置服务端 AI_API_KEY。使用 Sub2API 时 AI_BASE_URL 保留其 Anthropic 兼容的基础地址（例如 https://llm.example.com/v1），SDK 发送 /v1/messages；直连千问应使用对应区域 /apps/anthropic/v1 基础地址。SDK 使用 x-api-key，实际中转支持须验证。工作流生成始终严格校验结构、DAG 与工具权限。官方端点使用 SDK 结构化输出；自定义 Anthropic 中转仅对工作流设计使用单次普通文本 JSON，以规避强制 JSON Function Tool 兼容问题。固定类别若模型正常结束但细化不合法，页面明确提示使用可信内置模板草稿，确认后才保存或执行；自由编排、输出截断及服务异常仍拒绝。Agent 与 Judge 原有结构化输出和证据校验不变。旧 Responses 推理强度配置不再发送，推理由服务商决定；`AI_MAX_OUTPUT_TOKENS` 是每次调用预算，默认 32768，并非整个工作流总预算。修改配置后重启；API Key 不写入工作流。

输出预算优先级为节点配置 → 模型配置 → 全局默认。设置 `AI_MODEL_OUTPUT_TOKENS='{"model-a":65536,"model-b":8192}'` 可按服务端登记的模型 ID 设置默认预算；节点高级设置中的 `maxOutputTokens` 可覆盖，留空则继承。将全局变量设为 `auto` 或将模型/节点预算显式设为 `null`，即可交由 SDK / 供应商决定。实际可用上限取决于模型和中转站，请按规格设置；全局是默认值，不是硬性裁剪上限；达到长度上限时不会将截断文本或 JSON 当成成功产物。

### 1. AI 生成、保存与编辑

在首页任务输入框描述流程，选择自动分类或模板类别，点击「生成工作流并运行」后先预览，也可保存并编辑。例如：

> 建立完整的软件开发工作流：需求分析、技术设计、任务规划、前端和后端并行、代码审查、测试验收、人工审批、交付说明。

真实 SDK generateText + Output.object 生成声明式结构；后端 Zod + Kahn DAG 校验、Dagre 布局，生成成功后先预览冻结草稿，可直接运行或保存并编辑。生成时不会运行任何节点。使用节点库、拖拽、端口连线、选中连线后的 + 插入节点、属性面板、撤销重做和自动布局维护它。可保存、刷新、复制、导入导出 JSON。

### 2. 指定工作流执行任务

首页「网页分析」支持直接运行、预览、编辑副本；也可用 AI 生成或在工作流列表运行已有文档。输入一篇公开文章 URL，实际执行路径：

```text
开始（用户 URL） → 网页阅读 → AI Agent（总结） → 结束（产物）
```

新建并明确要求读取公开 URL 的任务使用 Tavily Extract → 总结 → 来源验收，与 Anthropic 模型服务解耦。本地历史网页节点及手工原文保留，不自动回退。DNS/Fake-IP、超时或 HTTP 失败后可点击「粘贴原文重试」创建独立运行，保留失败历史，注明“用户提供原文，未独立联网验证”；正文截断需明确限制。默认 Agent 接收工作流输入及直接前驱结果，字段绑定非空时只传绑定内容。运行详情查看真实输出、模型 token 使用量、工具调用标识、错误、审批和历史快照。无模型配置会明确拒绝运行真实 AI 工作流，不回退模拟。其他任务可以输入自然语言或 JSON。

### 3. 软件开发工作流

「软件开发」模板使用 Agent 节点生成需求、设计、前后端方案和代码建议、审查及测试方案，经人工确认后生成交付说明。它不修改仓库、不执行 Shell 或真实测试，输出不得假称完成实际开发。

## 核心架构

```text
React Studio  → Hono REST / SSE
                     ↓
           WorkflowEngine → ExecutorRegistry
               ↓               ↓
        Graph / Scheduler    真实 AI SDK Agent / 网页阅读 / 纯数据节点
        FSM / Router         (仅 server 层)
               ↓
           node:sqlite
```

Core 不依赖 React、Hono、AI SDK；执行器以名称注册。所有图保持静态无环，完成驱动调度，独立慢任务不阻塞已满足依赖的下游；三个 Join Rule；Node/Run FSM；SQLite 原子领取与结果、事件，重启可恢复成功结果，未知外部效果人工核实；实时 SSE 历史补齐。单个运行的并发上限并非全局上限。

## 安全与限制

- 本地受信任工具，默认只监听 127.0.0.1。没有公网认证、分布式 worker、子工作流、通用循环图或任意表达式。
- 网页阅读仅标准端口 HTTP(S)、公网 DNS/IP，固定解析结果；跳转重新验证，拒绝本机/内网/保留地址、URL 凭据，最多 3 次跳转、1 MB 响应、32,000 字正文、20 秒请求。动态 JS、登录、反爬和非 UTF-8 页面可能无法读取。
- 网页的正文、模型输入均仅作为数据；Agent 无 Shell、文件系统和外部写权限。只读网页工具仅访问用户指定 URL，或明确同时授权搜索和读取时读取服务商真实返回的最多两条来源；任意模型正文 URL 不进入白名单。启用 Tavily 会向该服务传输公开任务主题或授权 URL；不支持或没有证据时明确失败。不要粘贴敏感网站凭据、内网地址或私人数据。
- 真实 Agent 使用 ToolLoopAgent，最多 8 步、输出限制，禁自动重试，避免重复计费；取消/超时协作退出，迟到结果不激活下游。外部副作用不保证 exactly-once。
- 默认仍使用 .studio/workflows-v06.sqlite，不删除或迁移旧资料。旧演示节点保留只读识别与编辑，需替换为真实节点才可重新运行；旧模拟失败任务也必须清除模拟配置。

## 开发与学习

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```

演示工作流已从产品删除；必要 Mock 仅位于 tests。tests 中关键算法、真实 SQLite 进程恢复及真实 AI SDK 模拟模型/浏览器测试可离线运行，不调用付费模型 API。

- [DESIGN.md](DESIGN.md)：核心架构和 AI 生成设计
- [docs/architecture.md](docs/architecture.md)：DAG、FSM、汇合、恢复
- [docs/implementation.md](docs/implementation.md)：实现及核心验收
- [docs/research.md](docs/research.md)：参考源码分析
- [docs/visual-editor-architecture.md](docs/visual-editor-architecture.md)：画布适配与 SSE
- [docs/studio-ui.md](docs/studio-ui.md)：Studio 界面与运行记录
- [docs/network-tools.md](docs/network-tools.md)：Tavily 联网与 Fake-IP/SSRF 边界
- [docs/node-runtime.md](docs/node-runtime.md)：Node/SQLite 兼容性
- [AGENTS.md](AGENTS.md)：开发约定

MIT License

## Agent 编排与质量验收

- 配置 Agent 时选择 Role、内置 Skills、System Prompt 和节点模型。Skills 是内置专业指令，不额外授予工具权限；独立 Reviewer 使用新的调用上下文、只读输入，不启动 Agent Teams。
- `AI_MODEL_OPTIONS` 为可选的逗号分隔模型 ID 白名单，使用同一服务端 AI Provider；节点模型不在名单内则拒绝执行。API 密钥仅在服务端。
- 「验收」节点支持 Assert（安全 JSON 路径、非空、精确相等、包含、最小/最大长度）及 AI Judge（结构化逐项结论、依据）。验收失败、模型结构化输出错误、服务故障分别记录；任何一个都不当作通过，不自动重试。
- 「AI 生成」可自动识别或指定深度研究、软件开发、代码审查、内容生产、网页分析、技术方案评估；可信模板固定依赖和质量关卡，AI 细化每个 Agent 的职责，保存后可手动调整流程。自由编排仍可用。
- 运行详情展示实际已报告 Token、节点执行耗时和验收证据；未知 Token 标注未知，不从汇总节点重复计数。
- 验收默认读取一个激活的直接上游产物，多前驱时默认使用对应节点 ID 映射，也可指定单个来源。成功输出验收报告；如需后续使用原产物，请同时连接原产物节点与验收节点，使用 `all_success` 汇合。失败会阻断正常依赖。
- 详见 [源码审查及 Agent 编排设计](docs/agent-orchestration.md)。

### 字段与本地技能

配置 `AI_SKILLS_DIR` 后，Studio 可选择服务端登记的 Markdown 技能文件（不授予工具权限）。每文件最多 16 KiB；只读直接目录内普通 .md。属性面板直接增删字段绑定、结构化输出字段及 Verify 断言/标准，也可展开高级 JSON。字段绑定示例 `[{"name":"summary","source":"upstream","nodeId":"writer","path":["text"]}]`，只允许直接上游，未激活/缺失字段拒绝执行；非空绑定时只传绑定字段。结构化输出字段配置为 `[{"name":"summary","description":"产物摘要"}]`，使用 AI SDK 严格对象输出并将结果保存在 structured 字段。可配置每次模型调用输出 Token 上限。

## 正式模板、返工与 Artifact

首页提供六类真实 AI DAG，可直接执行冻结模板、预览或编辑独立副本；AI 生成结果可预览、直接执行或保存。事实型公众号任务会增加联网研究、真实来源绑定及验收，纯润色默认不联网。使用 Tavily Search + Extract；服务端可选 TAVILY_API_KEY，未配置时使用官方免密免费限流模式。指定 URL 直接提取，事实研究先搜索再提取，不依赖模型原生工具。普通对话与 Reviewer 不开启联网。Verify 可配置直接上游无远程执行及网页工具 Agent 的有界自动返工（默认另加 2 轮，配置 1–3 轮，手工和自动共享冻结谱系上限）；也可在已结束的运行详情选择安全 Agent、Verify 或确定性数据节点输入反馈/重执行依据（仅 Agent 消费反馈，其余按原配置执行）。返工创建新冻结运行，复用安全的既有产物，重新调度目标及下游，已处理的审批不复制或重放；缺少可靠原文或可归属的真实摘录、执行故障时停止，已有来源但引用不合格可返工无联网 Writer；原始结果和验收历史保留。运行详情支持时间线、DAG、结果三种视图，Markdown 渲染、后续返工、实际工具结果、结构化字段、复制及实际产物下载。 新建及模板 Agent/Verify 节点默认每次执行限时 5 分钟。非幂等节点超时或结果未知须人工决定；「重试并继续」仅在用户明确授权且已到安全边界时继续，已成功节点及历史尝试不重复执行或覆盖。旧工作流和冻结运行保持原超时配置。运行记录可按任务、工作流、状态和日期组合查询；点击查询或按 Enter 应用条件，重置清空并返回第一页。支持安全单条或批量删除（必须选择完整返工谱系）。详见 [编排增强源码审查与边界](docs/orchestration-enhancement.md)。

### Agent 工具白名单

在 Agent 属性中明确授权 `webSearch`（Tavily 搜索）、`webFetch`（Tavily 提取，仅用户指定网址或实际搜索来源）、`readWebpage`（本地受限读取）、`readFile`（本次文本附件）、`calculator`（确定性运算）。独立 Reviewer 不使用工具。配置可发送请求不代表实际工具执行。搜索元数据未核验；成功读取的本地原文或实际工具返回且可归属单一 URL、明确标注截取且与实际回执一致的远程摘录可作为相应事实的验收依据，后者不代表独立核验全文。无可靠证据时明确失败；历史数据只读兼容：旧 webExtractor 只读识别为 webFetch；旧原生联网需显式重新授权 Tavily；旧 codeInterpreter 运行明确拒绝，请手动选本地 calculator，不自动扩大权限或修改历史数据。远程工具不发送附件、不执行本地任意代码，不自动重放。

运行弹窗默认填写自然语言任务；无需输入的普通 DAG 可留空。已有结构化输入的自定义工作流可展开「高级输入（JSON）」并直接提交原 JSON 值。网页分析仅显示有效的网址/粘贴原文方式；原文回退只使用手动原文新运行。

已授权 `readFile` 的保存/编辑工作流（以及原先按显式附件输入授权该工具的适用首页内置模板）可以用「添加附件」表单填写名称和正文，无需编辑 JSON，不访问本机文件或建立上传存储。表单沿用既有输入协议：
```json
{
  "task": "总结这份用户提供的资料",
  "attachments": [{"name":"notes.md","text":"在此粘贴正文"}]
}
```
仅本运行、最多 4 个文件，每个 32,000 字符，总计 64,000 字符；禁止路径与读取其他运行。未经 readFile 的模型仅收到任务和附件名称，Tavily 联网与原始附件不能混用，必要时分开公开研究与私有附件分析。计算器不执行表达式或脚本。详见 [工具权限与质量闭环验收](docs/tools-quality-report.md)。

详细当前协议及安全边界见 [联网工具](docs/network-tools.md)；[Anthropic 原生工具验收](docs/anthropic-native-tools-report.md) 为历史记录。

Studio UI 使用 [shadcn/ui](https://ui.shadcn.com/) New York v4 / Radix 源码按需复用，配色、表单、标签页及反馈交互统一；详见 [UI 组件与主题验收](docs/studio-shadcn-refactor.md)。
