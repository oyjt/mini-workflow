# P0 执行可靠性验收

基线：main `a1a755a5c692e35eb5fea273f60212814bf0b40c`。独立工作目录、冻结安装 Node 22.23.2；基线 lint、typecheck、build、130 Vitest、12 Chromium E2E 均通过。仅运用隔离测试模型和临时数据库，不调用真实付费模型；设计稿四页面视觉保留。

## P0-A 错误协议

- 复用 ExecutorFailure 和 NodeFailure；生成 API 返回安全的 error/code/detail，不回传供应商异常名称、响应、请求头、原始输出和堆栈。
- 长度限制、结构化协议、模型配置/服务、输入、工具、超时和取消分开。保留截断的实报用量、已知输出预算和部分未知标记，拒绝截断产物，不自动重试收费请求。Core 仅为原有取消/超时 completion 附上诊断 code，不改变 FSM、调度与不确定状态。
- 前端 ApiError 保持兼容并显示预算。运行详情显示分类及处理建议。
- 新测试：AI 生成 API 错误/密钥不泄露、Agent/Judge 截断/模型错误/超时/取消、工具失败不激活下游。浏览器验证首页长度提示及节点失败详情。
- 实测：Node 22.23.2 pnpm check 全通过；新增单独浏览器用例通过。截图由隔离 SDK Mock 产生。

## P0-B 验收汇总

- 冻结定义仅统计 Verify。成功需真实逐项报告且全部通过；异常、未完成不伪称通过；明确业务失败优先于异常。
- 仅根据权威 skipped 状态及拓扑已成功/已确认不激活的前驱排除分支，因上游失败或取消阻断的 skipped 不视为通过。无需另建状态、事件或改变 Core。
- 5 个纯函数回归（无 Verify、单/多 Verify、进行中、失败/异常、跳过/取消和刷新快照）；浏览器两 Verify 首项通过、待审批 1/2 后 Judge 协议失败，刷新仍异常。
- Node 22.23.2 pnpm check 27 Vitest files/140 tests、lint/typecheck/build 通过；2 个 P0 Chromium E2E 通过。截图：p0-b-waiting-approval、p0-b-judge-invalid。

## P0-C 网页读取与手动原文

- 区分目标地址、DNS、Fake-IP、连接/超时、格式和空正文；保留每跳 SSRF 校验、DNS 固定、原长度限制，禁止代理 Fake-IP 例外和任意 TLS 绕过。仅提供正确配置代理真实 DNS/粘贴正文的指引，不修改宿主网络。
- 同一正式 DAG 可读 URL 或严格手动输入；手动原文不触发 DNS、HTTP 或 Agent 联网参数，保留用户来源说明及可选 URL 元数据，不伪称已联网。失败详情发起独立新运行，原快照和事件不变。
- Vitest 以隔离 DNS/HTTPS fixture 验证公网成功、Fake-IP、私网重定向、DNS 和内容失败、正文上限；分别经 Core DAG 验证 URL 及手动路径和真实断言。实际 Chromium 验证 Fake-IP 失败、手动对话框、手动成功、URL 成功。测试不代表真实新闻站点、真实代理或实际模型已连通。

## P0-D 内置模板上下文

只调整新创建或模板生成的 Agent 字段绑定，原有定义、运行快照、节点数、连线、Role、Skills、模型权限、Judge、Approval 和 End 不改变。原任务（含任意约束）始终完整传递，独立 Reviewer 收到被审查的真实正文而不是技术元数据；知识总结仅使用读取节点的完整文章语义（task、正文、标题、网址、来源、截断），不再同时传一份相同的手动原文。Judge 仍接收完整既有产物及原任务，不删减证据，超过 120,000 字符清楚拒绝且不调用模型。输出预算继续使用 32,768 默认，不扩大 SDK 重试次数。

| 模板 | Agent 所需直接输入 → 实际消费者 | Verify 核验来源 |
| --- | --- | --- |
| 深度研究 | 原任务 → facts/risk；facts.text + risk.text + 原任务 → report；report 的结构化 summary/evidence/recommendation 原样交付 | report 完整产物 |
| 技术方案评估 | 原任务 → facts/risk；两个直接前驱正文 + 原任务 → report；report 的三个结构化字段原样交付 | report 完整产物 |
| 软件开发 | 原任务 → requirements；其正文 → design → planning；planning.text → frontend/backend；两端正文 → reviewer；两端和审查正文 → testing；各 Agent 均另保留原任务 | frontend、backend、reviewer、testing 完整产物 |
| 网页分析 | 用户网址/原文及任务 → read；文章、来源、截断和任务 → summary；避免重复发送根输入正文 | summary.text 非空 Assert |
| 代码审查 | 原代码、任务与约束 → correctness/security；两端正文 + 原输入 → report | start + report 完整产物 |
| 内容生产 | 原任务 → outline；提纲正文 + 原任务 → draft；初稿正文 + 原任务 → reviewer | draft + reviewer 完整产物 |

对照测试：实际 WorkflowEngine、SQLite 内存库、SDK MockLanguageModelV4，模拟较长正文（每个普通 Agent 5,002 字符、结构化三个字段），利用 SDK 实际请求 prompt 序列化 JS 字符数求和，审批后继续。对照组移除字段绑定，其他拓扑、提示和调用保持相同（网页组两侧均用新版 read 输出，因此其对照多出 task 字段；C 阶段实际未优化为 12,670）。测量不是实际 Token、价格、模型产物质量或真实联网证明。

| 模板 | 对照请求字符 | 优化后请求字符 | SDK 调用数 |
| --- | ---: | ---: | ---: |
| 软件开发 | 71,591 | 69,634 | 8 |
| 网页分析（手动） | 12,709 | 6,580 | 1 |
| 代码审查 | 17,772 | 17,206 | 4 |
| 内容生产 | 22,782 | 22,293 | 4 |
| 深度研究 | 42,868 | 42,300 | 4 |
| 技术方案评估 | 42,848 | 42,280 | 4 |

六模板分别通过真实 SDK 执行链、审批、Verify 和冻结快照检查；所有 Agent/Judge 实际 maxOutputTokens 都是 32,768 模拟默认；累计 SDK 实际报告用量与调用数一致。回归绑定缺失/未激活拒绝、Judge 超长拒绝不重试、历史重执行复用 Agent 不重复计量、已有失败尝试与未知用量标识。不声称这些小幅序列化减少能按比例降低真实 Token。

## 完整 P0 验收

- Done：P0-A（错误协议）、P0-B（冻结验收汇总）、P0-C（网页故障及原文降级）、P0-D（六模板上下文）。依赖及锁文件未变化，不替换 Core，不启动 P1。
- 本地隔离 Node 22.23.2：`pnpm install --frozen-lockfile` 成功；`pnpm check` 包含 Lint、TypeScript、Vitest（28 个文件 / 154 个测试）及生产 Build，全部通过。真实 Chromium 通过生产 Hono 入口和临时 SQLite，`pnpm test:e2e` 16/16 通过。
- 原有回归覆盖普通/并行/条件 DAG、审批批准与拒绝、暂停恢复/真实子进程重启、取消、迟到结果、自动及手动返工、冻结历史、完整谱系删除、实际 Token 和 Markdown 安全渲染。新增四组 E2E 覆盖长度限制、验收中/异常/业务未通过、Fake-IP 和 URL/手动成功。保留四页面视觉基线；截图为真实 Chromium 隔离 fixture，不代表真实模型产物。
- 仍需用户真实配置验证：DeepSeek 原生搜索、真实 IT 之家链接及本地代理环境、真实模型六类任务的质量和费用。安全阻断保留，未开展付费调用。Node 原有 SQLite 实验警告、Vite 构建 chunk >500 KB 和 React 编译指令警告未在本阶段无关重构。
- 最终验收追加 P0-A 边界：真实 SDK Mock 报告 finishReason=error 时，结构化 Agent 与 Judge 的 NoObjectGeneratedError 必须归为 model_error 而非协议错误；保留报告用量及未知标志，2 个回归先红后绿。属于 P0 验收，不扩展 P1。
- P1-A～E 全部 Pending，等待用户确认。
