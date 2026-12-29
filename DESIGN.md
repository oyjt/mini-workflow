# mini-workflow 设计

## 项目定位

一个可实际运行的 DAG 学习与 AI 编排项目，而不是通用低代码平台。采用单包架构；不实现子工作流、动态 DAG、分布式调度、复杂插件市场、Agent Harness。保留已有 Core 调度、SQLite 持久化、人工审批与故障恢复。

## AI 编辑与执行

```mermaid
flowchart LR
  P[用户输入流程描述] --> M[AI SDK 结构化输出]
  M --> V[Zod + Graph 编译验证]
  V --> L[Dagre 布局]
  L --> E[保存并编辑]
  E --> R[选择工作流和输入任务]
  R --> D[冻结定义/布局/输入]
  D --> S[依赖驱动调度]
  S --> X[受限节点执行器]
  X --> B[SQLite 状态和事件]
  B --> U[SSE 执行结果]
```

- 自由 AI 生成只返回支持的节点类型和连线，要求唯一 start/end、节点全部可达、DAG 无环；已知类别由可信模板固定结构，模型只细化 Agent 指令。独立 ID、布局及元数据由服务端构建。仅允许模型从任务推导出的静态白名单中选择最小工具权限；不可生成任意代码或配置凭据；失败不写入草稿。
- 已保存工作流可编辑、版本 CAS、复制、导入导出。UI 编辑状态与运行状态分离，React Flow 控制节点和边。Coze 式拖入、点选、在线插入节点、属性面板与运行状态均使用 React Flow 官方能力。插入节点在一个撤销记录内提交，保留原条件边。
- Agent 节点直接使用官方 ToolLoopAgent，不自研工具循环。节点 config 包含 prompt、maxSteps、tools（五项新工具静态白名单（保留旧停用权限只读识别）；远程与本地权限分离）。默认传工作流输入和激活的直接前驱产物；字段绑定非空时只传明确字段，保留任务与必要验收依据。网页读取仅限任务指定 URL；明确授权 Tavily 搜索及提取时可读取最多两条实际返回来源。来源元数据未核验，不能将模型输出 URL 冒充事实。附件只由 readFile 在当前运行范围内读取；其他模型上下文去除原始附件内容。计算器有限运算，不执行代码。单次输出预算不是全工作流总预算。输出真实 text、step count、token usage 和实际工具调用标识，禁止伪造工具日志。模型配置由服务端环境变量提供，唯一官方 Anthropic Messages Provider。webSearch、webFetch 由独立 Tavily 固定端点确定性预取；指定 URL 直接 Extract，主题研究 Search → Extract，真实回执作为不可信模型输入、与运行记录关联。旧联网权限须重新授权。模型文本不替代回执；摘录需单一来源且明确本地截取状态，与持久化实际工具记录匹配才进入 Judge，不代表核验全文。旧远程代码解释器停用，明确拒绝旧授权而非隐式增加本地权限。服务端最多一次 Search 与一次 Extract，供应商实际额度未知。保留本地 SSRF 抓取及确定性计算器，，仅显式使用，不能与 Tavily 混用或自动回退。
- 网页节点在服务端用 Node HTTP(S) + pin DNS、安全公网 IP 验证和 Cheerio 提取正文，无执行 JS、登录或内网访问。URL 来自任务输入或授权搜索的真实来源元数据，非模型任意生成；正文有限大小并视为不可信数据。
- 纯数据节点用于学习 DAG 与审批；产品不提供模拟 Agent 或模拟失败任务。旧定义只保留读取/编辑与拒绝执行的保护，测试 fixture 不进入生产。

## 可靠性

Core 维持 compileGraph → ReadyQueue → beginAttempt → NodeExecutor → finishAttempt → SQLite events。边状态从冻结的来源节点结果派生，三种 Join Rule 先等所有入边可判定，全跳过不复活。节点输出与状态同事务，运行保存冻结定义和布局。等待审批不占普通执行槽，取消不再领取任务，执行器协作停止。稳定 idempotencyKey 只能在外部有实际幂等措施时防重复；未知效果人工核实。真实 Agent 禁止自动重试。迟到结果检查 AbortSignal，避免超时后错误成功。Scheduler 单实例、每 run 并发限制；不设计额外全局资源服务。

浏览器只使用共享 schema、图算法、领域类型和 Studio Adapter；Core 不导入 UI 或 AI SDK。运行权威在 SQLite，SSE 仅传播已提交的事件与快照。

验收汇总以冻结 Verify 和节点状态为准，区分未配置、待执行、执行中、通过、不通过、异常、跳过和取消。模型原始异常不返回前端，真实网页失败可重新提交正文并标注用户来源；Fake-IP/内网仍拒绝。

更完整的核心流程见 [docs/architecture.md](docs/architecture.md)，实际使用见 [README.md](README.md)。

## Agent 编排与验收增量

在现有运行快照和执行器注册机制之上扩展角色、内置技能、系统指令、服务端模型白名单、确定性验收或结构化 AI Judge。不改变 Kahn 编译、状态机、边状态、就绪队列和 SQLite 表结构。ExecutorFailure 携带结构化失败详情，随尝试和节点状态原子持久化；验收未通过、无效输出、模型故障独立区分。

模板按用户任务或显式类别选择可信 DAG；模型只细化 Agent 指令。Reviewer 是独立 Agent 调用，无常驻团队与工具权限。详见 [Agent 编排与验收](docs/agent-orchestration.md)。

质量型 Verify 可绑定冻结研究证据，必须引用已读取原文且不得添加虚假来源；可修正引用/质量错误时，仅返工无联网 Writer，重新审核下游。缺失/不可验证证据、模型故障、取消、已处理审批或次数上限时停止。原始定义、结果、输入与审批账本不覆盖。新子运行继承观察到的模型/单次预算及冻结工具/步数，历史未报告不虚构；谱系用量是实际报告合计，不是硬 Token 上限。

## Studio UI 组件规范

基础 UI 使用官方 shadcn/ui New York v4 / Radix 源码及 Tailwind v4 共享 CSS tokens，原生选择框保留表单语义。统一表单、标签页、折叠、表格、状态标记和菜单/确认弹窗，不把 UI 组件或私有状态引入 DAG Core。配色及真实验收依据见 [Studio shadcn/ui 统一改造](docs/studio-shadcn-refactor.md)。
