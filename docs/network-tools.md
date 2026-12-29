# 联网工具与代理网络

## IT 之家阅读失败的原因

现场只读诊断发现 `www.ithome.com` 的本机 DNS 解析返回 IPv4 `198.18.1.83` 和 IPv6 `2001:2::151`。它们分别位于保留的网络基准测试地址段 `198.18.0.0/15`、`2001:2::/48`，符合透明代理/TUN 的 Fake-IP 表现；系统 HTTP/HTTPS/SOCKS/PAC 代理开关未开启，并不排除 TUN。云环境通过已有 HTTPS 代理对用户提供的 `https://www.ithome.com/1/047/749.htm` 发出 HEAD 请求，目标返回 HTTP 200。这不是模型联网能力不足，而是本地 SSRF 检查拒绝了保留 DNS 地址。此次没有修改用户代理设置。

本地读取仍然要求标准 HTTP(S)、无凭据地址，禁止本地、内网及保留 IP；验证所有 DNS 答案后固定真实连接地址，每次跳转重新校验。不会为代理 Fake-IP 放行整个保留地址段。如果希望继续本地读取，请让受信任的代理对目标域名返回真实公网 DNS 地址（例如代理的真实 IP 域名规则），且必须满足全部地址的安全检查。

## 模型服务商原生搜索

依据 2026-12-26 [阿里云百炼 DeepSeek API](https://help.aliyun.com/zh/model-studio/deepseek-api) 和 [联网搜索](https://help.aliyun.com/zh/model-studio/web-search/) 官方文档，DeepSeek V4/V4.1（含 deepseek-v4.1-flash-1214）支持 OpenAI Compatible Chat Completions 的原生联网。当前 AI SDK 适配器按 [Provider-specific options](https://ai-sdk.dev/providers/openai-compatible-providers) 透传参数：

```json
{
  "enable_search": true,
  "include_tool_usage": true
}
```

继续使用已配置的 AI_MODEL、AI_BASE_URL、AI_API_KEY。无需额外搜索服务密钥，不再请求独立 Search/Fetch API。深度研究模板对已知 DeepSeek V4/Flash 模型默认开启；事实型内容或用户明确需要外部资料的任务分配研究节点及最小工具白名单。其他 OpenAI Compatible 模型可在 Agent 节点显式开启。普通 Agent、Reviewer、Judge、工作流生成等不携带联网参数。中转站必须实际支持和透传这些参数，不支持时运行明确提示配置或补充资料；不能仅凭模型名称断定能力，也不静默降级或重复调用另一服务。

搜索由模型服务商执行，可能产生费用；服务商内部次数不受本地工具调用次数限制。响应若报告 usage.x_tools.search.count，则在运行结果显示实际次数，否则显示已请求但次数未知，不伪造工具记录和来源；仅解析 SDK source URL 或提供方结构化 URL citation。真实来源元信息未核验；同时授权网页读取时，仅对实际返回白名单最多两条尝试安全原文读取，结果、失败、截断持久化。模型正文 URL 不属于此白名单。网页和搜索内容均为不可信数据；只对公开任务启用，不发送凭据或私密数据。独立 Reviewer、自动返工及手动安全重执行不得重放联网 Agent。

## 指定网页读取

原生搜索不是任意 URL 正文抓取，本地 read_webpage 和网页阅读节点保留严格 SSRF 检查（标准端口、公网 DNS/IP、固定连接地址、跳转重新验证、20 秒超时、1 MB 响应、32,000 字正文）。本地 Fake-IP 必须改用真实公网 DNS，不能因启用搜索而放行保留 IP。百炼 Responses API 的 web_extractor 属于另一协议，此次不实现；不能声称仅添加 enable_search 就保证获得指定网页全文。

测试经过真实本地 HTTP 服务验证 AI SDK 的实际请求字段、用量解析、普通节点不附带搜索参数、权限与 SSRF 边界。真实中转站是否支持与计费以其接口实际结果为准，不使用用户密钥调用收费服务。

## 工具权限和质量验收

`tools` 包含 webSearch、readWebpage、readFile、calculator。readFile 仅接收本次输入 JSON 显式提交的有限文本，禁止真实文件系统和跨运行读取；原始附件不能自动经 Start/Task 透传给模型或原生搜索。计算器输入为有限数值数组与固定操作。执行器保留 AbortSignal、每节点有限步数及最多 8 次本地工具调用。原生服务商内部次数不由本应用控制。

事实型文章的 Verify 要求实际已读取原文及可追溯引用；只获得搜索线索不通过。真实来源读取不等于证实每一项事实，Judge 仍需检查引用与摘要是否支持结论，明确未核验和冲突。不能自动补证时停止，已有证据但引用格式错误可安全打回 Writer，最多 2 次额外返工（硬上限 3），不重复外部读取或已处理审批。
