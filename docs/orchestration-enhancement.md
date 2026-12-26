# 编排引擎增强、源码级差距及阶段验收

基线：2026-12-26 main `903f32e`（既有 Agent / Verify 兼容修复均已合并，无未合并 PR）。只对 Studio/执行器及持久化运行快照作增量增强，不更换 DAG Scheduler、FSM、Edge State、Ready Queue、SQLite 和官方 AI SDK。

| 阶段 | 原有实现与差距 | 改造位置 | 验收 |
|---|---|---|---|
| 清理 | examples、Demo Agent 为展示逻辑 | examples/、scripts、server/executors、studio/document、web home/palette、测试 fixtures、CI | 无示例入口及命令；旧数据库、定义、历史不删除，执行拒绝停用节点 |
| Agent | 已有 Role、内置 Skills、System Prompt、模型名单及 Reviewer；无本地文件技能与字段输出 | studio/agent、server/ai、local-skills、property-panel | 真实 SDK Structured Output；无效绑定静态拒绝或缺失时执行失败；local Skills 不扩权 |
| 质量 | 已有确定性 Assert、LLM Judge、协议/模型/业务失败区分；无返工 | server/rework、service、routes/runs、run-detail、冻结运行事件 | 仅 acceptance_failed 自动触发；上限 1–3；重启幂等，人工反馈显式；不复制旧审批、不重放含未知副作用节点 |
| 模板 | 四类可信模板与生成入口，无正式预览 | studio/templates、server/ai/app、template-dialog | 六模板合法无环、完整质量门、真实 Agent；没有假模型执行 |
| 智能生成 | 四类分类、通用生成已存在 | studio/templates、generate-dialog | 六类路由，未命中自由生成，严格 Zod + DAG；先预览后保存 |
| 观测 | 既有用量、时长、结果与错误 | run-detail、run-metrics、server/ai/verify | 展示真实工具结果、结构化字段、可下载实际产物、返工历史、节点超时与每请求输出上限 |

## 参考实现（仅借鉴思想）

- Agency Orchestrator [assert.ts](https://github.com/jnMetaCode/agency-orchestrator/blob/3ecf3ba6a8a4ad722b25691f3c44a091e3c45a1b/src/core/assert.ts) 将机械结构规则交给纯函数；[verify.ts](https://github.com/jnMetaCode/agency-orchestrator/blob/3ecf3ba6a8a4ad722b25691f3c44a091e3c45a1b/src/core/verify.ts) 将上一版和未满足标准反馈给原专家，并区分模型核验故障。这里拒绝其核验失败跳过策略，协议失败不会通过，也不会自动返工。
- CCG [deep-research.md](https://github.com/fengshao1227/ccg-workflow/blob/de1c3f109a91262d19f7683cc86c11f4bd34e1ac/templates/engine/strategies/deep-research.md) 的多个视角并行与综合报告、[model-router.md](https://github.com/fengshao1227/ccg-workflow/blob/de1c3f109a91262d19f7683cc86c11f4bd34e1ac/templates/engine/model-router.md) 的任务类别及职责路由；本项目采用服务端模型白名单、各 Agent 独立执行，不引入 CLI/Teams。

## 操作和限制

- 内置模板：Deep Research（未启用原生搜索时分析用户给定材料；兼容模型节点启用后由模型服务商检索公开来源）、Software Development（设计/建议而非真实写代码）、Code Review（审查输入代码）、Content Production、Webpage Analysis（指定一个公开 URL）、Technical Evaluation。可从首页预览后直接冻结运行或创建独立副本，再在画布编辑保存。直接运行不会创建用户工作流文档。
- 返工：选择已结束运行中的无网页工具 Agent、Verify 或确定性 task/script/condition，输入反馈或重执行依据，创建独立新运行。仅 Agent 消费反馈；Verify/数据节点按原配置重新执行，Judge 会再次调用模型，明确输入依据才可提交。禁止 Start/End/Approval 作为目标；使用相同冻结图，复用未受影响的成功/跳过节点，不复制尝试、Approval 或费用。目标和下游重新调度，审批须重新决定。不确定、取消、未知执行器、独立未成功或旧审批禁止返工。每个父运行最多一个子版本，全链最多三轮；自动配置目标必须是 Verify 直接上游无网页工具 Agent，真实验收不通过才触发。点击「查看返工记录」可定位子版本；旧版本永久保留原始验收结果及原产物。可在失败后手动重试明确范围，不能盲目重放外部副作用。恢复扫描已失败父运行并查询持久化 lineage；已创建 pending 子运行正常恢复，禁止重复创建。
- 输出预算：Agent 的 maxSteps（1–8）与可选每模型请求 maxOutputTokens（128–1000000，留空继承、null 使用 SDK / Provider 默认）、Judge 单请求输出预算及节点超时。工作流生成、Agent、Judge 默认统一为 32768，节点 > 模型 > 全局；实际计量采用供应商用量，未知不冒充零。单次 SDK 调用最大输出不是全工作流硬性 Token 上限；返工受次数约束。SDK 只有正常 stop 才接受产物或生成草稿，预算耗尽 / length 即使附带文本也不能通过；结构化解析异常与模型故障分别报告。字段路径中未知直接上游、Agent 静态字段及原型属性拒绝；任意任务输入/JSON 深层路径仅运行时可确认。
- Artifact 为 SQLite 已冻结的实际产物，支持预览、下载纯文本/JSON，不触发真实文件写入或执行。复用产物明确标记且不重复计费。
- 测试使用官方 SDK Mock/本地 HTTP fixture，不访问付费在线模型；不声明真实商业模型质量或真实研发交付已验证。
