# Anthropic 原生工具迁移验收

## 背景与实际修复

基线 main `f2e2845a7e9fa86664ec20c6b064f9dda5a5749b`，独立分支 `feature/anthropic-native-tools`。用户的自建 Sub2API 上游实际为千问 Anthropic 兼容接口，原 Responses 运行没有实际搜索与提取回执。此前源码审查发现 Responses 到 Anthropic 的工具转换不能保证 web_extractor 映射及回程完整性，因此改为唯一 Anthropic Messages，避免双协议适配。

查阅 [千问网页抓取](https://platform.qianwenai.com/docs/developer-guides/tool-calling/web-scraping)、[千问联网搜索](https://platform.qianwenai.com/docs/developer-guides/tool-calling/web-search)、[AI SDK Anthropic Provider](https://ai-sdk.dev/providers/ai-sdk-providers/anthropic)。千问明确 DeepSeek V4.1 Flash 1214 支持 Anthropic web_fetch，需同时申请 web_search；SDK 直接请求应在 system 中传客户端标识。真实 npm 官方包源码 `@ai-sdk/anthropic@4.0.129` 存在 `src/tool/web-fetch-20250910.ts`、`src/tool/web-search_20250305.ts`、`src/anthropic-prepare-tools.ts`、`src/anthropic-language-model.ts` 等实际定义、序列化、JSON/SSE 反序列化及 provider-executed tool 映射。与现有 AI SDK 7.1.20 的 provider 4.0.43 / provider-utils 5.0.99 兼容。

- 删除 `@ai-sdk/openai` 和 `server/responses-extractor.ts`，改为 `createAnthropic({baseURL,apiKey})(id)`。不再使用 Responses、自定义 extractor fetch 中间层或 OpenAI 专用推理参数。
- 原生 `webSearch_20250305` + `webFetch_20250910`，仅明确授权、最大调用数及最大正文 token 限制。实际回执 server_tool_use 与匹配的 web_search_tool_result / web_fetch_tool_result、使用量 server_tool_use 计数，未知计数保持未知。无需 Function Tool 模拟远端抓取。仅对已配置自定义端点的联网调用按千问文档要求发送独立 system 客户端标识，官方 Anthropic 不带该标识。
- 证据分离：搜索线索不是正文；抓取文本与实际 URL、调用 ID、来源匹配，单一未本地截断的摘录才进入现有 Verify；远程摘录不代表完成独立全文核验。未调用、失败、不匹配、超限拒绝交付，已有证据失败详情保留。旧响应与历史工具记录可读取，不修改数据库；旧 webExtractor 仅等价映射为 webFetch，不自动添加搜索授权。旧 codeInterpreter 明确拒绝，用户需要手动选本地 calculator；新确定性计算仍走安全本地工具。
- 保留 DAG、SQLite、Ready Queue、FSM、Verify/Rework、源证据、审批、恢复、工具权限及本地 SSRF。原生工具不发送附件、不自动重放；本地安全读取与计算仍有真实必要场景且中转未实测，不删除。普通文本和 Reviewer 不默认联网。
- 只更新模型设置、工具属性与真实执行结果展示；维持 UI 设计与原有业务边界。

## 配置

```dotenv
AI_MODEL=deepseek-v4.1-flash-1214
AI_BASE_URL=https://llm.example.com/v1
AI_API_KEY=你的中转站密钥
```

用当前已配置的 Sub2API 基础 URL（若是 Anthropic 兼容 /v1/messages 路由，可保留现有 /v1），不要附加 /messages 或 /responses。SDK 用 x-api-key 和 anthropic-version，不向网页端、日志或公开报告输出真实密钥。直接连千问按对应区域的 /apps/anthropic/v1 基础地址配置。旧 AI_REASONING_EFFORT 不再发送，原有 AI_MAX_OUTPUT_TOKENS、分模型、分节点预算继续保留。不改用户实际 .env，不读取密钥或收费调用。

## 实际验证结果

| 测试 | 结果 |
|---|---|
| Node.js 22.23.2 锁定安装、Lint、格式、Typecheck、Build | 全部通过 |
| Vitest：原 DAG/SQLite/权限/返工/恢复与新 Anthropic 协议 | 31 文件、163 测试通过 |
| 真官方 SDK 本地 HTTP | 实际 POST /v1/messages，x-api-key、anthropic-version、独立文档要求 system 标识、真实 web_search_20250305 / web_fetch_20250910 字段和 max_uses；没有 web_extractor |
| 普通文本、SDK JSON 工具结构化输出、本地 calculator 多步调用 | 通过 |
| 真实 SDK SSE | 实际 Messages SSE content_block_start/delta/stop、server_tool_use 和 web_fetch_tool_result，输出文字与抓取记录保留 |
| 实际 DAG | 本地 HTTP fixture 经真实 WorkflowEngine，网页抓取→Writer→Judge 成功；无调用、抓取失败与历史 codeInterpreter 均明确失败；基准本地读取无隐式回退 |
| Playwright 真实 Chromium | 20/20 通过，50.9 秒 |
| 正式生产启动 + 真 SDK 本地 fixture + Chromium | 实际设置、首页运行「网页分析」、远程工具成功回执/计数 1、摘录与来源、Judge 成功；截图 3 张，均为测试数据 |
| GitHub Actions | 以最终 PR 的检查结果为准 |

这里的真实 SDK 测试指本地 HTTP/SSE fixture，不是实际 Sub2API 连接或真实千问/DeepSeek 收费调用。没有使用真实凭据、不产生真实搜索或抓取费用。当前用户实际中转鉴权和原样返回 content blocks、Token/费用及真实网页内容尚未经授权验证。已通过完整离线协议测试；建议用户先跑一条明确公开 URL 任务，检查实际 toolResults、evidence 和 Verify，再运行完整公众号事实任务。不建议直接发布正式版本。

仅创建 PR，未合并 main/未发布 Release。
