# Responses API 统一与远程工具：验收报告

基线 main `5710c16c663c115b2a4ec43140c1ddbd10a58db0`。独立分支 `feature/responses-api`，不合并 main、不发布 Release。本轮未读取用户密钥、未调用收费模型或远程收费工具，未修改用户现有数据库和系统代理。下方“真实 SDK 请求/结果”指官方 SDK 经过本地 HTTP/SSE 测试服务的实际协议传输，不是现实互联网搜索、远程 Python 容器运行或真实 LLM 输出。

## 1. 源码审查与独立提交

| 阶段 | GitHub Commit | 结果 |
|---|---|---|
| 0 | `ed347d26fca5e0a7300524bdcdd2b0f79afb4708` | 最新 main、已安装 SDK、实际 npm 源码和现有 Core/权限/Verify 审查；30 文件、160 测试通过 |
| A | `14db4196f9d78a2835b9bc318cfbfecc0b10e156` | 统一 Responses Provider、移除 Chat/Gateway 分支；31 文件、161 测试通过 |
| B | `9d54005dafc28f54d4ade8c4afcf5801b17ffed8` | 官方 webSearch/codeInterpreter + 白名单网页提取协议、HTTP/SSE fixture；31 文件、164 测试通过 |
| C | `c3197d71f4ff89d2335951b7bbff8cf7956f8727` | 提取证据与持久化实际记录关联、SSE completed/done 去重、返工安全；31 文件、165 测试通过 |
| D | `a405dcc5ba215d7022fb54451b5d9e28b16119c3` | Studio、任务授权与内置模板、用户补充千问官方协议兼容及工具计数；31 文件、166 测试通过 |
| E | 本报告所在最后一次独立提交 | 完整回归、Xiaomi 事实模板实际协议验收、兼容错误、Fake-IP 检查和浏览器截图 |

详见 [实施前审查](responses-api-preflight.md) 与 [联网工具](network-tools.md)。实施中收到用户补充的千问官方网页抓取文档和代码示例，明确了 goal/output、SSE、实际工具用量的合同。以正式文档为协议依据，未假定中转站的所有 Responses 字段都与 OpenAI 一致。

## 2. 实际代码与依赖变更

- `package.json` 与锁文件：移除 `@ai-sdk/openai-compatible@3.0.112`，替换为 `@ai-sdk/openai@4.0.145`；保留 `ai@7.1.20`，无新增无关直接依赖。无 Chat Completions 或多协议 Provider 选择。
- `server/models.ts`：唯一 `createOpenAI({baseURL,apiKey}).responses(modelId)`；省略 Base URL 使用官方默认端点。保留服务端密钥、模型 ID 白名单及输出预算。
- `server/ai.ts`：官方原生工具，ToolLoopAgent、实际 providerExecuted call/result、错误分类、输出与记录边界；保留结构化输出、安全取消、重试关闭。
- 新增 `server/responses-extractor.ts`：官方 SDK 扩展 fetch，只在显式授权的自定义 Responses 请求中注入已公布的工具类型与思考参数；解析实际 HTTP Item 与 SSE、关联结果、并发隔离。不新增 Provider 框架，不伪造普通 Function Tool，不绕过原 SDK 的文本、结构化输出、工具循环。
- `server/verify.ts`、`server/rework.ts`、`studio/agent.ts`、`studio/document.ts`：证据状态、真实工具回执匹配、远程执行不重放。保留冻结图、旧历史、审批与返工谱系，不增加循环或新引擎。
- `studio/templates.ts`、`server/app.ts`、`server/routes/runs.ts`：明确任务范围后最小授权；自定义 Responses 端点可尝试远程工具，未知不写作已验证；已有六模板，无新分类或节点类型。
- `web/src`：现模型设置、Agent 属性与运行详情统一远程/本地权限、工具结果、实际用量、摘录/原文/未核验状态及失败原因。保留此前 Studio 布局与 shadcn/ui。
- 删除废弃的 `AI_GATEWAY_API_KEY`、`AI_STRUCTURED_OUTPUTS` 和 Chat `enable_search/include_tool_usage` 的运行代码、配置及针对旧协议的测试；不是数据库数据删除。原配置若使用 Gateway 或 Chat-only 中转地址，用户须改为实际 Responses 支持的 AI_API_KEY、AI_MODEL、AI_BASE_URL；没有安全方式自动猜出可用端点。保留旧定义显式权限字段的只读解析（避免丢失现有用户数据），不提高既有权限。
- **暂不删除** `server/webpage.ts`、Cheerio、IP 安全检查、本地确定性计算与文本附件读取。用户要求远程真实覆盖所有必要场景才可删除，目前尚未进行付费中转实测且本地手工资料/离线计算仍实际有用。
- DAG Scheduler、FSM、Edge State、Ready Queue、SQLite schema、审批及现有恢复逻辑不变。代码增加主要为已有 SDK 尚缺的公开 extractor 扩展及必要协议测试；不以删除安全机制换取精简。

## 3. SDK 和工具协议验证

| 项目 | 实际本地 HTTP/SSE 结果 | 真实中转结论 |
|---|---|---|
| 普通文本、流式文本、结构化输出 | 官方 SDK POST /v1/responses；正常文本、严格 JSON Schema、分片 SSE 文本、实际 Token 回执、AbortSignal 断开通过。模型输出长度异常不交付截断产物 | 待真实模型验证 |
| 普通 Function Calling | 官方 SDK 的本地 calculator 两阶段 Function Call → function_call_output，返回 5，SDK 工具循环通过；非工具请求不含远程工具 | 待真实模型 |
| web_search | 官方原生工具类型与真实匹配 provider call/result，实际来源 URL 保留为未核验；旧版 count=3、实际接收调用=1，明确二者不同 | 真实资料检索未执行 |
| web_extractor | 百炼官方字段及千问 goal-only 摘录（无状态记 returned）、完成 Item、分片并行 SSE、completed/done 同一记录去重；真实请求同时有 web_search, web_extractor 和 enable_thinking=true；实际返回 URL 与摘录匹配。新版 tool_usage / 旧版 usage.x_tools 均解析，未知次数不推断 | 用户实际中转未调用；不得宣传已获得网络原文全文 |
| code_interpreter | 官方 SDK 自动容器、请求禁用网络且无 file_ids，实际 provider call/result 和 logs=5；未返回实际执行结果不交付，不保存远程图片 URL/文件；与本地 Function Tool 不混用 | 千问官方示例为 type-only + 思考参数，无法证明接受 SDK 的容器与网络配置，等待实际协议验证，不移除隔离约束 |

网页提取支持已发布的 `goal/output` 与 `status/urls` 形态；若无 status，显示实际返回摘录而非完整成功。空内容、非法 URL、缺失结果、已知失败或超限均拒绝。多 URL 内容无法安全归属、截断不作为充分证据。真实工具记录与计数分开；模型自行生成 URL 不当工具结果。供应商的新/旧计数字段分别见 [千问网页抓取](https://platform.qianwenai.com/docs/developer-guides/tool-calling/web-scraping)。代码解释器依据 [千问代码解释器](https://platform.qianwenai.com/docs/developer-guides/tool-calling/code-interpreter) 与 OpenAI SDK 实际源码，不能据上游文档猜测未知 relay 支持或计费。

## 4. 事实验收、返工与预算

- Verify 要求 local verified 或与实际持久化 web_extractor 工具结果逐项匹配的单 URL、未本地截断 extracted 摘录。远端可能只提供部分网页；其事实范围限于实际可归属的摘录，不能冒充独立核验全文。纯搜索元信息、模型生成来源、混合来源或不完整结果不通过。用户手动原文仍沿原入口标为用户提供、未独立联网。
- 实际引文校验拒绝虚构或不合格 URL；修复文章中 URL 后紧接中文括号的误识别。证据真实存在而 Writer 引用错误可以有界修订，不重复联网。缺失可靠证据、不安全错误停止。提供方可以在一次授权请求内查询/提取补充资料；没有可靠的按需远程再研究机制，不自动重放已冻结的联网或远程代码执行节点以避免计费与副作用。
- 返工原谱系、次数上限（默认额外两轮）、节点模型与单次输出预算继承，不重置或覆盖审批记录。每次 SDK 调用预算与步数受限；收到提供方明确报告超过节点上限或过多工具 Item 后停止，但无法在服务器内部执行前锁住次数/成本。现有系统无全工作流 Token/费用硬上限；用量未知/部分则明确显示，不伪造全局预算，也未建设第二套限额引擎。
- 模型异常、结构化输出错误、工具配置错误/不支持、调用失败、缺证据/质量不合格分开。工具失败后尽可能保留已经收到的实际工具结果/证据/用量；不记录原始供应商错误内容、密钥或请求头。

## 5. 七个场景验收

| 场景 | 已执行结果 |
|---|---|
| 普通问答 | 无强制远程工具；普通 SDK 文本及 SSE 通过，自由编排不要求 Verify |
| 联网搜索 | 真 SDK 本地协议 fixture 检验真实请求字段、工具匹配和返回来源；实际互联网未调用 |
| 网页读取 | 真 SDK HTTP/SSE fixture 和实际 DAG（远程工具 → Writer → Verify）通过；无本地网络 reader 被调用；真实网页未读取 |
| Fake-IP | 198.18.1.83、198.19.1.83 在真实函数校验拒绝，1.1.1.1 控制组允许；云端 DNS 查询 www.ithome.com 实际返回 EAI_AGAIN，真实本地 reader 返回 dns_error。远程 fixture 能在本地 reader 不可用时工作；真实中转和真实目标页面的 Fake-IP 突破未验证；E2E 已验证 Fake-IP 安全拒绝和手工原文新运行，不放行保留地址 |
| 远程计算 | 官方 SDK 请求/结果协议 fixture 日志输出 5；不是实际远程 Python 执行 |
| 小米汽车微信公众号 | 以用户同一任务生成内容模板；真实 SDK 本地 HTTP fixture 连通事实研究（一次工具请求，明确实际来源与摘录）、提纲、撰写、独立审核、修订、Structured Judge 及交付，完整 DAG 成功。fixture 明确只是例子，不包含真实汽车事实。另有真实 Chromium 回归用 Mock 模型与本地来源 fixture 验证首次不合格、只返工 Writer、第二轮成功、来源节点不重跑。实际文章和真实来源未生成，不宣称实测质量 |
| 异常与回归 | 空摘录、多来源未核验、明确 unsupported_tool、私有/保留地址、错误模型/格式、SSE 中断/取消、超时、审批、恢复、并发、冻结历史、真实子进程 SQLite 恢复、返工与批量删除均有回归覆盖 |

## 6. 实际自动化与页面验收

Node.js 22.23.2，锁定 pnpm 安装成功。阶段 E：`pnpm lint`（格式与 Lint）、`pnpm typecheck`、`pnpm test` **31 文件/166 通过**、`pnpm build` 通过；实际 Chromium 158 本地执行 `pnpm test:e2e` **20/20 通过，50.1 秒**。另以正式生产服务启动入口、临时 SQLite 和实际 HTTP fixture 连接真正的 Chromium，执行首页「网页分析」→ 运行 → 远程摘录 → 质量验收 → 结果界面，验证真实 ToolLoopAgent 回执、服务商报告次数 2、摘录未报告完整状态及来源不可冒充全文，独立 smoke 通过。实际验收共捕获 40 张截图（含 3 张正式生产启动入口+真实 SDK HTTP fixture）；首页六模板、编辑器、运行列表、时间线/DAG/结果、远程权限/计数/证据、审批/暂停/取消、明暗主题与移动端逐项验证，检查截图联系表，无新增整体 UI 改版。截图全部使用临时测试数据而非用户真实运行。

构建仍存在既有 Vite 大 chunk、Node browser externalized、React compiler directive 警告；Node 22 原生 SQLite ExperimentalWarning 预期，未引入新的 SQLite 驱动。最终 PR GitHub Actions 的独立 Node 22/24 矩阵结果以其实际 checks 为准。

## 7. 剩余限制与发布建议

- 真实用户中转没有被调用：三工具的实际支持、真实来源返回、远程容器隔离/日志字段、真实 Token/计费、Fake-IP 环境下公开网页、完整小米汽车文章与事实质量都不能标为通过。
- 建议用户以自己的正式配置，在明确预算和授权的情况下先验证普通问答、一个公开网页 URL、确定性计算，再验证完整事实任务。若实际中转不支持 SDK 容器或非标准 SSE，请提供脱敏请求及响应/SSE（尤其 tool status、goal、output、usage、tool_usage、code/outputs），只补真实协议，勿提供密钥。
- 保留本地安全读取与确定性计算，只有真实远程能力覆盖必要场景、用户确认后再考虑精简，不以猜测删除实际功能。
- **建议暂不发布 v1.0.0。** 作为代码候选可以进入 PR 审阅；本地自动化与协议回归通过，不等同于实际中转或真实事实文章验收。完成用户侧真实测试后再判定可发布。只创建 PR，等待人工审核，不合并 main 或发版。
