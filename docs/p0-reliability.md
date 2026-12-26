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
