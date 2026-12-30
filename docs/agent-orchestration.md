# Agent 编排增量设计与源码审查

审计基线：2026-12-25，main `a8b9db73ca19251c08a2756ca3ede8a0a8c8c1bf`。保持单包、现有核心状态机、DAG 调度与 SQLite。文中只提炼参考项目思路，不移植其实现。

## 源码差距

| 位置 | 现状 | 设计 |
|---|---|---|
| [studio/document.ts](https://github.com/oyjt/mini-workflow/blob/a8b9db73ca19251c08a2756ca3ede8a0a8c8c1bf/studio/document.ts) | Agent prompt、maxSteps、网页开关 | 增加 role、skills、systemPrompt、可选 model；增加 verify 配置，目标限定直接激活上游 |
| [server/ai.ts](https://github.com/oyjt/mini-workflow/blob/a8b9db73ca19251c08a2756ca3ede8a0a8c8c1bf/server/ai.ts) | ToolLoopAgent、单模型、通用结构化 plan | 服务端模型 ID 白名单；Role 与 Skills 提供职责指令，不提升权限；任务分类选择可信模板，再由模型细化 Agent 指令 |
| [server/executors.ts](https://github.com/oyjt/mini-workflow/blob/a8b9db73ca19251c08a2756ca3ede8a0a8c8c1bf/server/executors.ts) | 注册 Agent 等，无 verify | 注册 verify，先纯 JSON Assert，再 AI SDK Structured Output Judge；失败与模型错误分别记录 |
| [src/engine.ts](https://github.com/oyjt/mini-workflow/blob/a8b9db73ca19251c08a2756ca3ede8a0a8c8c1bf/src/engine.ts) / [src/schema.ts](https://github.com/oyjt/mini-workflow/blob/a8b9db73ca19251c08a2756ca3ede8a0a8c8c1bf/src/schema.ts) | 已持久化 attempt、错误、输出；安全 JSON path/失败传播 | 仅增加通用序列化失败详情并复用安全路径，仍由既有 FSM 和 SQLite JSON 记录原子提交。失败节点不能向下游传递成功产物，不改 Edge State 或 Ready Queue |
| web/src/components/workflow/property-panel.tsx、generate-dialog.tsx、web/src/pages/run-detail.tsx | 只有基础配置、生成描述、原始 usage JSON | 角色、技能、模型选择器、验收规则、类别选择；实际模型、节点用量、耗时、结构化验收结果和错误原因 |

## 参考源码取舍

- Agency Orchestrator [src/core/assert.ts](https://github.com/jnMetaCode/agency-orchestrator/blob/3ecf3ba6a8a4ad722b25691f3c44a091e3c45a1b/src/core/assert.ts)：确定性校验不消耗模型 token；先检查可量化约束。保留 exists、non_empty、eq、contains、min/max_length 等安全 JSON 规则，避免任意正则、命令与文件读取。
- [src/core/verify.ts](https://github.com/jnMetaCode/agency-orchestrator/blob/3ecf3ba6a8a4ad722b25691f3c44a091e3c45a1b/src/core/verify.ts)：逐项验收、只按标准评判、真实用量、区分核验器故障与不合格。不同之处是 mini-workflow 使用 AI SDK Output.object 严格结构及逐项编号校验，故障不无声跳过，不自动返工或通过。
- CCG [model-router.md](https://github.com/fengshao1227/ccg-workflow/blob/de1c3f109a91262d19f7683cc86c11f4bd34e1ac/templates/engine/model-router.md)：角色/阶段选择模型、独立上下文审查。mini-workflow 的模型 ID 只能来自服务端白名单，一个已配置 Provider 或 Gateway，无 Go bridge。
- [full-collaborate.md](https://github.com/fengshao1227/ccg-workflow/blob/de1c3f109a91262d19f7683cc86c11f4bd34e1ac/templates/engine/strategies/full-collaborate.md)、[review-audit.md](https://github.com/fengshao1227/ccg-workflow/blob/de1c3f109a91262d19f7683cc86c11f4bd34e1ac/templates/engine/strategies/review-audit.md)、[deep-research.md](https://github.com/fengshao1227/ccg-workflow/blob/de1c3f109a91262d19f7683cc86c11f4bd34e1ac/templates/engine/strategies/deep-research.md)：任务分类、独立审查、阶段质量门。可信模板固定图结构，模型只细化节点指令。Reviewer 是普通 DAG Agent 节点，使用独立上下文，可选其他已登记模型；不建 Teams，不自动循环返工。

## 实施顺序与验收

1. Agent 配置及模型选择：旧定义无新增配置仍可加载，配置校验、未知模型拒绝，API 不返回密钥或地址；Reviewer 禁工具、无常驻会话。
2. Verify：断言纯函数、来源仅直接上游、缺失字段失败，Judge 按明确标准返回逐项结论；错误输出、验收未过、模型故障分别编码，不默认通过、不自动重试收费调用。失败详情与 attempt 同事务，成功后才触发现有下游。
3. 模板：软件开发、知识收集、代码审查、内容生产，用户可指定或自动按任务分类；其它保留自由生成。已知模板的结构、权限、验收/审批不能由模型任意改写，保存后仍可手动编辑。知识条目可处理用户提供的公开网址；非联网内容可使用自由模板。
4. Studio：明确角色、技能（仅内置提示指令）、模型、系统提示词、验收模式、实际耗时、结果及 token 使用量，未知用量不假装 0；总量不从 End 节点重复累加。
5. 验证：保留已有 core/SQLite 恢复；Vitest 验证结构化模型失败、断言失败、审批、取消、恢复；真实浏览器通过模板生成、配置和运行。无实际在线模型密钥时使用 SDK 官方 mock 或本地协议夹具，不能声称付费模型已调用。

不实现子工作流、循环 DAG、分布式 Worker、常驻 Agent Teams、CLI 桥接、插件市场。未更换调度器、FSM、Edge State、ReadyQueue、SQLite 或技术栈。

### 人工核实与 Judge 引用边界

未知执行结果必须由用户明确决定后才能继续。Studio 默认提供「重试此节点」和「确认失败」，二次确认后自动记录实际用户动作、节点及异常类别，补充说明可选，无需填写 JSON。重试只授权一次新尝试（可能重复计费或产生副作用），处理完全部待确认节点后点击「恢复」，既有成功节点及旧尝试不重跑、不覆盖。Verify 无可信验收报告时不允许手工确认成功（服务端亦拒绝），仅重试或按失败处理；普通节点仅在确有实际结果时展开高级补录，Agent 可填写正文和声明字段，复杂产物支持 JSON，仍必须说明实际获得结果的依据。普通任务的真实 JSON 输出可以为 `null`（包括根路径绑定）；非空路径必须存在，Agent 产物须包含非空 `text` 和配置声明的字符串型 `structured` 字段。不补造模型用量、联网工具回执或来源。服务端根据本次提交的实际条件边与汇合策略预检所有仍可能执行的直接下游：即使其他前驱仍等待审批或尚未结束，也检查已激活边的绑定；已确定跳过的分支不强制补字段。失败保留待核实状态，不消费核实决定，不修改 Core 原始暂停/恢复语义。浏览器先校验已经确定的直接依赖，条件边及多前驱由服务端权威判断。

Judge 的 evidence 必须是单个实际产物值内连续原文（允许证据外层空白），不能拼接非连续段落或跳过否定/条件行。JSON 字段名和序列化分隔符不算证据，逐项协议问题仍标记 `invalid_output`，与实际验收不通过分开。字符串匹配仅验证引用存在，不等于事实或语义真伪的自动证明。Judge 兼容唯一完整 JSON、单一 Markdown JSON 围栏、数组、顶层单条/编号映射及 checks 的单条/编号映射/JSON 字符串；严格拒绝多候选、重复字段、额外嵌套、未知字段、整体与逐项结论冲突。理由最多 1,000 字符，连续证据最多 4,000 字符，优先短理由和最短有效原文。故障详情只记录有限已知字段路径、错误码、输出长度、HTTP 状态及供应商重试标记；不记录供应商原文、请求或响应。401/403/429/5xx 分别提示检查认证、授权、额度限流和服务状态；供应商重试标记不授权自动重新调用，模型仍禁用自动重试。

网页提取节点仅授权提取、未授权搜索时，缺少公开 URL 属于输入错误，在实际联网之前停止，不产生模型调用、联网请求计数或模拟提取失败回执。Tavily 请求数仅在参数校验完成、未取消并即将发出实际 fetch 时累加；HTTP/网络失败仍是已尝试请求，安全预检和参数拒绝不计入。对旧记录仅只读复核冻结任务/显式网址字段和真实提取失败回执，不扫描附件或其他产物；不修改历史数据。

已读取来源必须与真实成功工具回执及准确正文匹配；延伸阅读仅可独立一行标注“延伸阅读（未实际读取）：[链接](URL)”或同标注裸 URL，不混入事实来源，不能作为验收通过证据。
