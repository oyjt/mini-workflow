# 工作流生成兼容与 Vite 开发入口修复

基线 main `109d2e6234e9ae8731097fdc07826c07fb938212`，独立开发分支 `fix/generation-structure-fallback`。本轮两个用户报告的问题分别提交，不改变模型运行协议、DAG 执行、Verify、SQLite 和历史数据。

## 1. 模型输出不符合工作流结构协议

源码审查：现有固定类别已由可信 `workflowTemplate()` 确定节点、连线、权限、证据、验收与审批；模型只需要补充名称及 Agent 职责。旧生成代码将任一结构解析失败、缺少 Agent ID、非法图统一归为相同错误。AI SDK 7.1.20 的官方 `@ai-sdk/anthropic@4.0.129` 在未知模型（例如 DeepSeek 中转）使用 `Output.object()` 时，可退化为名为 `json` 的 Function Tool 并指定 tool_choice。本地真实 HTTP fixture 已验证旧请求发送该工具，拒绝其时旧协议无法生成；实际用户 Sub2API 的具体拒绝/输出内容未获授权读取，不能武断归因于中转。

新行为：
- 仅针对已配置的自定义 Anthropic Messages 中转，工作流设计使用一次普通文本 JSON 请求，不发送强制结构化 Function Tool，不新增付费重试。官方 Anthropic SDK 原有结构输出路径保留；Agent 执行、Judge 结构与真实远程工具不变。
- 生成服务器只接收唯一完整 JSON 或一个合法 JSON 代码围栏，兼容旧唯一 workflow 包装；按原 Zod 约束和 compileGraph、工具权限及 Verify 依赖规则校验。拒绝多个候选、非法图、超权及不完整输出。
- 固定模板请求仅携带任务、类别及待细化 Agent ID/标题/职责。**模型正常结束**但 JSON 或补充节点定义不合法时，丢弃全部不可信模型细化，使用原任务与权限创建已校验的可信内置模板草稿；没有新增模型调用。成功响应原文档结构不变，增加 `X-Workflow-Generation: template`（否则为 model），页面实际显示该草稿来源、未保存/执行，需用户确认。
- 自由编排仍必须通过完整校验；模型输出长度截断、服务失败、SDK 未正常结束、超时、取消，不伪称模板生成成功，不保存草稿。非法 JSON 与不合格 DAG/结构显示不同的安全提示，不泄漏模型原始内容、API Key 或供应商错误请求正文。

## 2. Vite 开发环境打开网页报 node:util

实际依赖链 `web/src/api/runs.ts → studio/run-summary.ts → src/state.ts`，后者顶层导入 `node:util.isDeepStrictEqual`，导致 Vite dev 浏览器执行模块时即崩溃；此前生产构建摇树优化可能使此问题不显现。真实 Chromium 启动开发服务已复现原报错。修复时原有 `assertRunMutation()` 字节级不变地移至仅存储层使用的 `src/storage/mutation-guard.ts`，SQLite/Memory 存储导入新位置；共享 FSM 迁移和状态终止函数除去 Node import 外字节级不变，无 Polyfill、无新增依赖。原不可变定义、审批、核实和终态保护不变。

## 3. 已验证的结果与边界

- Node.js 22.23.2，锁定安装、Lint/格式、Typecheck、Vitest（33 文件/166测试）、Build 通过；构建不再出现 node:util externalized 警告。
- 本地真实官方 Anthropic SDK HTTP fixture 验证单次普通 Messages 请求不带 tools/tool_choice，合法 JSON/围栏、空输出/缺失节点 ID 的可信模板回落、非法循环/多个 JSON/越权拒绝及长度/服务/取消失败。已有 SDK SSE、Agent/Verify、安全/SQLite 回归仍通过。
- 独立真实 `pnpm dev` + Chromium 在修复前成功捕获用户报出的 pageerror；修复后新建临时 SQLite 和本地 HTTP 模型 fixture 验证首屏、实际生成（仅一次请求）、明确模板回落说明、确认保存、编辑和刷新，页面无任何 pageerror。Playwright 新增实际 Vite dev 开发服务器接真实 SDK 本地 fixture 的可重复回归；不依赖生产环境 tree-shaking。最终真实 Chromium 全套 21/21 通过（56.1 秒）。
- 所有模型验证均为本地协议 fixture，不读取用户真实密钥或实际数据库，不调用付费模型。用户真实中转的输出及完整真实联网事实文章仍未调用验证；建议更新后直接重新生成原任务，若模型正常结束却无合法细化，预览将显示真实可信模板说明。自由编排失败请按具体提示处理。

未发布 Release，未合并 main。GitHub Actions 结果以本 PR 最新检查为准。
