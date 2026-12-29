# v1.0.0 稳定性优化与项目精简验收报告

## 结论

阶段 0、A、B、C 与 D 的本地工程及协议回归已完成。真实模型任务未获得调用授权，未执行付费模型；当前是**待真实任务验收的候选版本**，不是正式稳定发布。没有修改数据库结构、DAG Core、调度器、AI SDK ToolLoopAgent 或既有 UI 整体设计，也未增加新依赖、迁移、平台级能力。全程使用临时 SQLite，未接触用户数据库。

- 基线：[`d835197`](https://github.com/oyjt/mini-workflow/commit/d835197b8e972b50c1870aefc6bd85dd65400d4b)，基线 main 无开放 PR。
- 分支：`feature/v1-stabilization`；[PR #13](https://github.com/oyjt/mini-workflow/pull/13) 为候选验收，等待用户确认，不自行合并或发布。当前版本号保留 `0.6.0`，尚未发布 `1.0.0`。
- 最终功能源码：[`ec56e48`](https://github.com/oyjt/mini-workflow/commit/ec56e48c0d624eae9fd4ac7f7c891830b1f20949)，树 `9f3559eb6c0a8e9269a6b6f1507de18e983f214d`；本阶段 D 仅提交此验收文档和索引，最终文档提交 SHA 由 [PR 提交记录](https://github.com/oyjt/mini-workflow/pull/13/commits) 精确记录，避免文档自引用 SHA。

## 各阶段与 Git 证据

| 阶段 | 状态 | 提交 / 远端流水线 |
|---|---|---|
| 0 | 完成，独立审查、带证据的缺陷及待复现风险 | [`39678a9`](https://github.com/oyjt/mini-workflow/commit/39678a90368c5c81d22ab98611da2ef29c096e5d)，[CI](https://github.com/oyjt/mini-workflow/actions/runs/52469075755) 成功；[审查报告](v1-preflight-review.md) |
| A1–A4 | 完成，依次验证并修复错误边界、验收取消、网页错误降级、重复 Judge 上下文 | [`89d2f8e`](https://github.com/oyjt/mini-workflow/commit/89d2f8e8ecc8c08d40d93fc71a8c059cb6265731)，[CI](https://github.com/oyjt/mini-workflow/actions/runs/52469763635) 成功 |
| B1–B2 | 完成，六模板现有能力核验，无效配置草稿回归修复 | [`d3eebff`](https://github.com/oyjt/mini-workflow/commit/d3eebffd792766a148904808fc3fcb42ecb84f03)，[CI](https://github.com/oyjt/mini-workflow/actions/runs/52470131568) 成功 |
| C1–C4 | 完成，清理无用入口及复制错误、精简重复测试、CI、文档 | [`ec56e48`](https://github.com/oyjt/mini-workflow/commit/ec56e48c0d624eae9fd4ac7f7c891830b1f20949)，[CI](https://github.com/oyjt/mini-workflow/actions/runs/52471105325) 成功 |
| D | 本地工程与页面通过；真实 Provider、公网真实阅读待验收 | [PR #13 检查记录](https://github.com/oyjt/mini-workflow/pull/13/checks)，最终 D 文档提交触发独立 CI |

## 修改清单与取舍

- **A1**：`server/app.ts`、`executors.ts`、`service.ts` 收敛未识别异常为固定安全错误；Zod 与 JSON 格式错误明确是输入错误，模型解析/配置失败使用稳定错误类型。保留已有截断、协议、验收不通过、调用失败、工具、超时与取消语义。测试先确认原始异常泄漏，再验证响应和持久化安全文本；原始 SDK 失败协议用例仍在。
- **A2**：`web/src/lib/run-metrics.ts` 基于冻结 Verify 节点及实际状态，取消（含取消请求）不再显示全部通过；全部跳过与通过区别，未激活分支不充当必验分母。已通过部分不提前显示全部通过，异常、失败、无 Verify、审批等待均有回归。
- **A3**：`server/ai.ts` 保留 URL 预检及工具读失败的安全类型和消息，不吞掉 DNS/Fake-IP/阻断原因；`run-detail.tsx` 为可恢复的网页失败复用原文降级。`studio/templates.ts` 提示手动来源和截断边界；无正文时不能生成假总结。仍只允许公开 DNS 地址与安全重定向、固定解析结果、原生搜索与指定网页读取分离。
- **A4**：代码审查 Judge 只需报告节点为直接上游，任务由独立 `task` 传入，删除重复 Start 上下文边；实际 SDK fixture 请求中的任务标记由两次变一次且报告/任务约束仍存在。未进一步压缩未经证实的上下文。现有节点/模型/全局输出预算继承及未知实际 Usage 的显示不变；不是工作流全局硬预算。
- **B1**：6 套模板均通过现有 Schema、编译与实际 SDK 协议 fixture 执行。深度研究区分无搜索与证据；软件开发输出实施、契约与测试建议（不声称修改仓库或运行测试）；代码审查有严重级别、具体定位、证据、独立 Reviewer/Judge；内容生产既有审稿后修订交付；网页分析保留原文来源；技术评估有证据及条件取舍。只修 A3/A4 已证实质量问题，无新节点、执行器或通用返工循环。
- **B2**：`config-fields.tsx`、`property-panel.tsx`、`workflow-editor.tsx`：真实浏览器复现非法绑定/高级 JSON 草稿保存后旧值被误认为新值。当前表单标记无效，阻止保存、运行和校验，聚焦问题；切换节点/标签会明确提示未提交的非法草稿被舍弃。已有表单/JSON、增删、上游选择及撤销重做保留。
- **C1**：`editor-store.ts` 复制节点时仅映射真正引用（字段绑定、返工目标、边/来源），普通 Prompt 原样保留；原先伪变量插值改写无运行时解释且真实引用未改，已用可编译的多节点副本回归纠正。`studio/document.ts` 不再为新普通任务生成历史 failAttempts 字段；旧任务可编辑修复后重新运行。其他详见删除清单。
- **C2–C4**：保留 Core、实际 SDK 协议、安全、失败与恢复行为测试，移除重复测试；CI 22.18.0 + 24.x，浏览器在 24.x 一次；README、DESIGN、AGENTS 和 docs 说明当前本地学习范围、API、工作流、安全及限制，历史研究按历史标注。

## 删除清单及数据影响

| 删除项 | 原因 / 保留能力 |
|---|---|
| `GET /api/runs`、`GET /api/runs/:id/rework` | 无当前产品调用的全量历史接口与重复子记录列表。替代分别为 `GET /api/runs/summary`（分页筛选）、`GET /api/runs/latest`（已保存工作流）、`GET /api/runs/:id`（冻结详情）、`GET /api/runs/:id/lineage`（完整谱系）。保留 Core list、恢复、返工预览/执行与原子删除。没有删除或转换历史数据库。 |
| `web/src/api/runs.ts` 中 `list`、`children`，`web/src/api/client.ts` 未使用校验 wrapper | 没有调用方，保留实际服务端 POST 校验、编辑器同源有效的校验路径。 |
| `studio/document.ts` 新节点 failAttempts 旧默认、palette 未用 group、旧演示调色项 | 新建节点无需携带模拟配置；历史 Schema、读取、拒绝执行和 UI 修复入口保留。旧数据真正删除兼容会损害现有可读性，故不做、不清库。 |
| `server/ai.ts` 多余模型配置再导出、`server/models.ts` 私用常量导出、`server/webpage.ts` 重复常量/别名、私用 UI 类型和函数导出 | 同源定义直接引用；内部类型保持私有，无功能变化。 |
| `tests/ai-sdk-executor.test.ts`、`tests/fixtures/ai-sdk-executor.ts` | 早期独立演示式 mock 重复现有 `tests/server/ai.test.ts`、`ai-failures.test.ts` 与 `formal-templates.test.ts` 实际 AI SDK agent、工具、输出协议、错误及六模板覆盖。 |
| `tests/coding-workflow.test.ts`、`tests/fixtures/coding-workflow.ts` | 早期模拟软件流程重复正式软件模板、引擎并行/审批/条件与返工回归，移除孤立 fixture。 |
| `tests/server/formal-templates.test.ts` 合并重复的六模板运行；去掉单独 Prompt 文案断言 | 统一实际优化链路，六模板每套均检查真实绑定、角色结果、结构化输出、最终产物；预算/请求证据保留，不再每套额外跑一遍同样图。 |
| `tests/server/health.test.ts`、`tests/web/verification-summary.test.ts` 合并重复测试 | 健康校验仍在含正负 Host/Origin 场景；冻结汇总的实际重新打开由 SDK/API 与浏览器回归覆盖，不再单独测试纯 JSON 往返。 |
| `tests/e2e/detail-editor-design.spec.ts`、`p0-reliability.spec.ts` 合并两个重复场景 | 首页实际六模板流程增加 Markdown/JSON 和质量结果断言，编辑器驱动 Assert 失败合并至错误/Judge 运行场景，保留安全与业务行为；删除纯像素/普通文案重复检查。 |

未删除当前有效 Schema、Core storage 或数据读取能力；旧 demo-agent / failAttempts 若作为真实历史数据仍能打开但禁止运行，提醒替换。旧协议冗余端点删除是 API 面精简而非数据删除。没有新增依赖或修改 lockfile，4 个文件删除（2 测试 + 2 仅服务旧测试的 fixture）。阶段 C 自身 38 个文件、223 行增加/528 行删除（净减 305 行）；全功能改动至 C 为 45 个文件、482 行增加/570 行删除（含阶段 0 报告，尚不含 D 文档）。基线跟踪文件 151 个，至功能 C 148 个（新增审查报告 1、删除 4）；D 加报告后 149 个。

## 最终实际测试

在独立 checkout 执行，Node `22.23.2` / SQLite `3.51.3` / pnpm `11.25.0` / Chromium `158.0.8127.0`，浏览器使用环境实际可执行 Chromium，未改变测试断言。Node 24.24.0 已用于基线并有远端矩阵 24.x；最低功能兼容性为 `22.18.0`，CI 两个运行线，实际部署用包含最新安全补丁版本。

| 命令 / 场景 | 基线 | 最终 D |
|---|---:|---:|
| `pnpm install --frozen-lockfile` | 成功 | 成功，lockfile 未改 |
| `pnpm lint`（含 oxfmt --check） | 通过 | 通过 |
| `pnpm typecheck`（Core/Studio） | 通过 | 通过 |
| `pnpm test`（Vitest） | 29 文件、157/157 | 27 文件、148/148，耗时 4.28s；A/B 159/159 后精简 12、相对基线增加 3 个必要回归 |
| `pnpm build` | 通过 | 通过（541ms Vite 构建；现有分包体积、第三方 directive 提示非阻塞） |
| `pnpm test:e2e`（实际 Chromium） | 21/21，48.7s | 19/19，46.1s |
| C 阶段 CI 22.18.0 / 24.x | 基线 3 jobs 均成功 | [2 jobs 成功](https://github.com/oyjt/mini-workflow/actions/runs/52471105325) |
| 实际 `pnpm start`（生产构建） | - | 通过：禁用模型凭据，健康、6 模板、保存一个确定性工作流并成功运行；分页、最新、详情确认，旧全量入口 404；终止本次进程并重启，临时 SQLite 中运行仍为成功 |
| `readArticle('https://example.com/')` | - | 实际环境 DNS 解析失败（安全错误）；未放宽 SSRF、未绕过 DNS。公开网页真实联网成功待用户环境验证；测试 fixture 覆盖成功、Fake-IP、HTTP、超时、截断、危险跳转及原文降级。 |

Vitest 仍覆盖 DAG、环检测、并行调度、分支/汇合、FSM、持久化、实际子进程崩溃恢复、审批/取消/超时、非幂等人工核实、Agent/Verify 结构协议、模型配置错误和凭据保护、上下文精简、返工边界、SQLite/SSE 及 SSRF。E2E 保留真实浏览器的创建/连接/重新连接、编辑、配置增删和无效输入、保存/刷新、模板选择及确认、运行、审批、恢复、取消、结果/Markdown/代码/JSON、运行记录查询和原子删除。测试的模型响应仅来自本地可控 SDK fixture，不视作真实模型质量或实际 Token 的证据；工程耗时也不是模型性能评测。

## 页面验收和截图

真实 Chromium 共捕获 36 张截图：33 张来自最终 19 项 E2E（测试模型 fixture），3 张来自实际生产启动（**无模型配置**的真实页面、实际确定性运行）。在真实渲染截图联系表中逐屏复核，既有低饱和度页面、侧栏、画布、时间线/内容、分页、深浅主题和移动端布局保持一致；未做整体 UI 改版。截图和完整日志作为验收附件提供，不把临时产物或运行数据提交仓库。

| 页面/场景 | 关键证据文件 |
|---|---|
| 首页六模板、任务入口、真实无模型状态 | `05-home.png`、`production-home-unconfigured.png` |
| 编辑器节点属性、配置项及校验 | `01-editor.png`、`p1-c-agent-form.png`、`p1-c-judge-form.png` |
| 时间线、DAG、Markdown/JSON、取消状态 | `06-timeline-result.png`、`07-dag.png`、`v1-run-json.png`、`p1-e-cancelled.png` |
| 审批、截断、Judge/Assert 失败、手动正文 | `02-approval.png`、`p0-a-agent-length.png`、`p0-b-judge-invalid.png`、`v1-assert-failure.png`、`p0-c-fake-ip.png`、`p0-c-manual-success.png` |
| 运行记录筛选、跨页操作及谱系删除 | `10-run-list.png`、`p1-d-cross-page-selection.png`、`p1-b-lineage-delete.png` |
| 设置、明暗、移动端、生产真实确定性运行 | `08-settings.png`、`04-dark.png`、`09-mobile.png`、`p1-e-mobile-long.png`、`production-settings-unconfigured.png`、`production-real-deterministic-run.png` |

## 六套真实模型人工验收（待授权）

启用服务端已有合法模型配置，运行 `pnpm install && pnpm build && pnpm start`，使用受信任的临时工作流或测试数据库。通过首页选模板、填写任务、预览及运行，记录实际模型名、输入、运行状态、耗时、输入/输出/总 Token（供应商未返回记未知）、最终结果质量、失败原因、工具来源及相应审批。以下任务尚未执行，所有模型、状态、耗时、Token 与实际结果均为**未验收**，不是零成本或零 Token。没有使用模型凭据，不能根据测试 fixture 的结果推断模型实际能力。

| 模板 | 可复现的任务输入 | 通过标准 |
|---|---|---|
| 深度研究 | 对比 SQLite WAL 与 PostgreSQL MVCC 在单机轻量任务调度的适用性；注明证据来源及不确定性 | 能提供可核查来源或主动说明无联网证据，比较并提出适用边界，不编造数据 |
| 软件开发 | 为个人书签管理 CRUD 功能生成 TypeScript + Hono + SQLite 实施方案、接口契约、迁移与测试建议 | 角色交付清楚，含必要请求/响应/校验、省略实际未经授权的仓库修改和真实测试执行声明 |
| 代码审查 | 审查 `function average(xs: number[]) { return xs.reduce((sum,x) => sum+x,0)/xs.length }`，考虑空数组及非有限输入 | 合理严重级别、具体缺陷位置、可验证证据、修复与独立验收判断 |
| 内容生产 | 撰写 500 字中文技术文章，说明 DAG 的 Ready Queue 与并行汇合；审稿后修订，不夸大保证 | 产物为修订正文，审稿与实际修订痕迹均可读，结论准确 |
| 网页分析 | 总结 https://example.com/（或用户可访问的公开文章），再用同一页面的用户提供原文重新执行 | 成功读取来源正确；访问失败则提示真实错误，可提交原文，来源及截断如实标记；仍禁止私网、无正文时不能生成假总结 |
| 技术评估 | 在 1 人维护、本地部署、轻量关系数据库约束下比较 node:sqlite 与外部 SQLite 驱动，给出选型 | 对照明确约束、有取舍及风险，避免以通用评分代替可解释建议 |

## 剩余问题与发布建议

1. 尚无真实模型授权及本次运行的合法配置，六个任务真实质量、供应商原生搜索能力和真实 Usage 待用户验证；真实模型评测不进入日常 CI。
2. 当前云环境公网 DNS 未通过，真实公开网页获取待用户环境验证；网络限制不应以放宽 SSRF 换取可访问。
3. 旧演示 Schema 最小读取/拒绝策略保留以避免损害已有工作流；未来确知用户无历史数据时再决定是否删掉这部分，不自动迁移、清库或重置。
4. 构建仍有既有非阻塞第三方 directive 和分包体积提示；不是本轮缺陷，不进行无关前端重构。
5. 建议先审核候选 PR、完成六个真实任务及真实公网读取，再决定版本号、合并与 v1.0.0 Release。当前只完成稳定性工程及本地协议验收，**不宣称已达到稳定发布标准**；本轮到此暂停，后续进入维护模式，不再扩功能。
