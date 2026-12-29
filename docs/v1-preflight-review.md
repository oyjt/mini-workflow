# v1.0.0 实施前审查（阶段 0）

## 基线与项目边界

2026-12-29 核对 GitHub `main` 为 `d835197b8e972b50c1870aefc6bd85dd65400d4b`（#12 已合并，文件树 `82ac5a58c1575232d84aabefc9c4f415e6482526`），无开放 PR。从该提交创建独立 `feature/v1-stabilization`。不实施子工作流、动态/循环 DAG、独立搜索、团队、分布式或生产级平台功能。数据只用临时 SQLite，模型只用本地 fixture；不迁移、不删除用户数据、不触发真实模型计费。

审查 README、DESIGN、AGENTS、docs、package.json、CI、src、server、studio、web 与 tests。DAG 编译 `src/graph.ts`、边状态 `src/router.ts`、ReadyQueue/汇合 `src/scheduler.ts`、FSM `src/state.ts`、引擎 `src/engine.ts`、SQLite `src/storage/sqlite.ts` 与恢复测试已具备静态图、并发、状态转换、审批、超时/取消、进程退出恢复与非幂等人工核实，保持不变。Hono 服务仅协调现有 Core；Studio 冻结运行定义，事件/产物/返工谱系已有权威服务和真实测试。

## 核验结果与实施计划

| 项目 | 已有功能 / 源码证据 | 缺陷或风险、最小方案及拟改文件 |
|---|---|---|
| A1 AI 错误 | `server/ai.ts`/`verify.ts` 已区分 length、error、invalid_output、acceptance_failed；`executors.ts` 防原始供应商异常进入存储。`tests/server/ai-failures.test.ts` 已覆盖实际 SDK fixture 和中断。 | 确认 `server/app.ts` 的兜底 `Error.message`/`SyntaxError.message` 直接返回，且 `ai/status` 预算诊断可能出错；`verify` 模型 resolver 位于保护之外。复用 ExecutorFailure/固定安全错误，保留已知用户输入错误，不向 UI 返回供应商请求/响应。核验真实 SDK 原有失败语义。 |
| A2 验收汇总 | `web/src/lib/run-metrics.ts` 计算 frozen Verify，已有 `tests/web/verification-summary.test.ts` 与 P0 E2E，多验收节点和未激活分支已实现。 | 确认若 Verify 都通过后在人工审批取消，当前 `passed === total` 仍返回验收通过；最小增加取消/取消请求判断，不改变成功/失败历史与分支分母。 |
| A3 网页 | `server/webpage.ts` DNS 固定、Fake-IP、跳转限制，`readWorkflowArticle` 支持手动原文且无 DNS/HTTP；专用 WebpageError 分类与手动新运行/UI 提示已存在。 | 确认 `executeAgent` 预校验 `inputUrl` catch 吞掉具体 Fake-IP/阻断原因，工具失败只通报泛化消息；知识模板提示未直接强调 `truncated` 和 manual 来源；仅恢复安全错误信息，提示正文截断/来源，保留 SSRF；不扩大访问或搜索。 |
| A4 Token/上下文 | `studio/templates.ts` 绑定实际必要字段，知识总结避免原文重复；`server/models.ts` 节点覆盖模型与全局/auto、`studio/run-usage.ts` 用 null 表示未知；Judge 已拒绝超长 120k 字符。`formal-templates.test.ts` 已实际对比请求字符数。 | 确认 review 的 Verify 同时收到 Start 与报告，Judge 又单独传 task，重复原始输入；缩减为仅报告来源且 task 仍保留。审查结构化输出是否重复，若无证据不改；不做全局 token 控制。所有绑定/DAG、截断失败与报告未知用量回归。 |
| B1 六模板 | `studio/templates.ts` 六套，内容已有独立 Reviewer→revision→verify→end；软件仅建议和测试方案，研究/评估/审查已有证据、取舍提示。`formal-templates.test.ts` 六模板 SDK fixture、最终产物已有回归。 | 不新增节点或执行器；仅根据 A3/A4 明确问题校验模板。真实外部模型未经授权不能验证答案质量，标记待验收。 |
| B2 节点表单 | `web/src/components/workflow/config-fields.tsx` 与 `property-panel.tsx` 已有绑定/结构字段/Assert/Judge 表单、高级 JSON、直接上游静态校验，已有真实 `detail-editor-design` E2E。 | 待复现风险：Field blur 失败仅局部设置提示并保留旧合法值；编辑器 save/run 不读取临时错误，可保存旧值造成用户误以为保存了无效稿。最小阻止存在无效本地配置的提交，验证纠正后保存/刷新和增删保持，不新增 UI 布局或全局编辑架构。 |
| C1 冗余 | `demo-agent` 只读旧数据 Schema、旧 failAttempts 拒绝运行/返工，现有 `examples.test.ts` 证明确实可打开已有工作流。 | 删除这些会使已有 SQLite/导入文档不再可读；不擅自做。保留读取识别/执行拒绝，仅清理当前新节点不必要的旧默认字段、无引用旧出口/文件。模型正文兼容 JSON 是当前 Provider 行为，仍必须 schema/证据验证，不是历史数据库兼容。 |
| C2 测试 | 核心、三种汇合、真实子进程、恢复、审批、SSRF、Judge、返工及 UI 不可删唯一覆盖。 | `formal-templates.test.ts` 双套六模板执行可合并到实际优化链路；部分简单健康或重复 SDK fixture/文案微断言可并入真正行为场景。只按证据删并记录替代，无删除数字目标。 |
| C3 CI | `.github/workflows/ci.yml` 22.18.0/22.x/24.x，仅 24.x E2E。`.nvmrc` 22.23.2，engines >=22.18.0。 | 22.18.0 作为最低功能兼容 + 24.x，移除重复 22.x，保留 24.x 浏览器。部署仍推荐安全补丁。 |
| C4 文档 | README/DESIGN/AGENTS 已有核心和用法，P0/P1/历史源码调研保留证据。 | DESIGN 仍写离线模拟 Agent，README 部分过时类别/兼容设置说明。收敛当前启动/架构/安全/Studio 指南，明确学习型项目。 |
| D 验收 | 真实 `pnpm check` 和 Chromium E2E、临时 Studio 运行。 | 实际记录命令与数字、关键页面截图、六个真实模型人工任务和状态。无真实模型授权不宣称达到稳定发布要求。 |

## 基线实测

- 云电脑独立 checkout，Node 24.24.0、pnpm 11.25.0；首次 offline 安装缺注册表元数据，正常 `pnpm install --frozen-lockfile` 退出 0。`pnpm check` 退出 0（Lint/格式 115 文件、两套 typecheck、Vitest 29 文件 / 157 项、build；Vite 非阻塞 directive 提示）。
- GitHub main [已有 CI](https://github.com/oyjt/mini-workflow/actions/runs/51951359970) 三个 job 全部 success（24.x 含真实 E2E）。本次本地已列出 21 个 E2E；尝试 Playwright 默认浏览器及 `/usr/bin/chromium` 均启动失败（本机实际二进制缺失）；官方 CDN 下载 403。找到已验证可执行 Chromium 158.0.8127.0，使用 Node 22.23.2 和本机隔离 fixture 重新执行全部真实 E2E，21/21 通过（48.7 秒），有实际截图；未降低断言。
- `src` 核心运行数据结构不变，不新增数据库迁移。保留源码历史记录，所有测试使用本地临时数据；各阶段独立提交，最终不合并 main 或发布 Release。
