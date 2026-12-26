# P0 执行可靠性验收

基线：main `a1a755a5c692e35eb5fea273f60212814bf0b40c`。独立工作目录、冻结安装 Node 22.23.2；基线 lint、typecheck、build、130 Vitest、12 Chromium E2E 均通过。仅运用隔离测试模型和临时数据库，不调用真实付费模型；设计稿四页面视觉保留。

## P0-A 错误协议

- 复用 ExecutorFailure 和 NodeFailure；生成 API 返回安全的 error/code/detail，不回传供应商异常名称、响应、请求头、原始输出和堆栈。
- 长度限制、结构化协议、模型配置/服务、输入、工具、超时和取消分开。保留截断的实报用量、已知输出预算和部分未知标记，拒绝截断产物，不自动重试收费请求。Core 仅为原有取消/超时 completion 附上诊断 code，不改变 FSM、调度与不确定状态。
- 前端 ApiError 保持兼容并显示预算。运行详情显示分类及处理建议。
- 新测试：AI 生成 API 错误/密钥不泄露、Agent/Judge 截断/模型错误/超时/取消、工具失败不激活下游。浏览器验证首页长度提示及节点失败详情。
- 实测：Node 22.23.2 pnpm check 全通过；新增单独浏览器用例通过。截图由隔离 SDK Mock 产生。
