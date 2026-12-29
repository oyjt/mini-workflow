# 联网工具、Anthropic Messages 与代理边界

项目统一使用 `@ai-sdk/anthropic@4.0.129`（`ai@7.1.20`）及官方 ToolLoopAgent，移除 OpenAI Responses、Chat Completions 和自定义 extractor transport，不增加独立搜索服务。配置 AI_MODEL、AI_API_KEY、可选 AI_BASE_URL。标准 Anthropic 基础 URL 如 `https://api.anthropic.com/v1`；Sub2API 的 Anthropic 兼容端点则用其基础地址（通常以 /v1 结尾），SDK 实际发送 POST /v1/messages，x-api-key 与 anthropic-version。直连千问官方文档的 /apps/anthropic 路径配置为 /apps/anthropic/v1（SDK 添加 /messages）。

千问公开文档明确 DeepSeek V4.1 Flash 1214 支持 Anthropic 网页抓取，调用须同时启用搜索；对已配置自定义端点的联网调用在 system 独立块加入文档规定的 `x-anthropic-billing-header: cc_entrypoint=cli;`。不将该标识发到官方 Anthropic 端点。工具类型使用 SDK 对应的稳定版本，千问按工具名称类别识别。真实中转可否透传、鉴权以及实际收费需验证，未进行付费实测。

| 工具 | 实际协议/约束 |
|---|---|
| webSearch | `anthropic.tools.webSearch_20250305`，明确限制 max_uses，实际 server_tool_use 和 web_search_tool_result；URL 元数据仅未核验线索 |
| webFetch | `anthropic.tools.webFetch_20250910`，同时授权搜索，max_uses、max_content_tokens；匹配实际 server_tool_use 与 web_fetch_tool_result，文本正文、来源和失败记录；单一来源未本地截断的实际摘录可核验对应事实，不宣称核验全文 |
| readWebpage | 保留本地 SSRF、DNS、固定连接、跳转验证、超时、取消、响应及内容上限；仅指定公开 URL 或同时授权搜索时的真实来源最多两条 |
| readFile | 仅显式当前运行文本，不访问宿主文件系统，不跨运行；原生联网不传入用户附件 |
| calculator | 确定性有限数值运算，不执行代码 |

旧 `webExtractor` 经工具配置解析等价映射 `webFetch`，不新增 webSearch 权限、不编辑数据库及历史快照。旧 `codeInterpreter` 保留只读识别，运行明确拒绝；必须用户选择 calculator，不能自动升级权限。历史 web_extractor 回执只读用于原有证据记录。

真实用量优先读取 `usage.server_tool_use.web_search_requests` / `web_fetch_requests`（不报告即未知）；与实际工具调用数分开，不以模型正文、计数或搜索摘要替代真实抓取结果。工具出错或未返回实际成功证据不得自动降级至模型记忆。不能证明供应商内部单次执行成本，保留已有步数、输出预算、有限工具调用、失败停止及审批、返工冻结、不盲目重放机制。

本地 Fake-IP 198.18.0.0/15 等保留地址仍拒绝，禁止关闭 SSRF。远程抓取发生在供应商环境，不保证用户实际中转可以获取受限网页；保留独立的本地公开读取与手工粘贴原文（注明未独立联网核验）。未经明确授权不调用付费模型。真实调用和浏览器协议测试均使用本地测试服务器，非实际互联网检索。

参考：[千问网页抓取](https://platform.qianwenai.com/docs/developer-guides/tool-calling/web-scraping)、[千问原生联网搜索](https://platform.qianwenai.com/docs/developer-guides/tool-calling/web-search)、[AI SDK Anthropic Provider](https://ai-sdk.dev/providers/ai-sdk-providers/anthropic)。
