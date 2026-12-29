# 联网工具、Responses 协议与代理边界

## Fake-IP 与本地读取

此前现场 DNS 返回 `198.18.x.x` 和 `2001:2::/48`，属于网络基准测试保留地址，符合透明代理/TUN Fake-IP 表现。本地 SSRF 校验仍拒绝保留、内网、回环、链路本地 IP、URL 凭据及非标准端口；DNS 全部结果必须安全，固定真实连接、每跳验证、20 秒超时、1 MB 响应和 32,000 字正文上限。不能增加代理例外或关闭校验。若需要本地读取，应配置目标域名返回真实公网 DNS；或由用户明确授权远程读取、或粘贴原文（注明未独立联网核验）。不修改系统代理设置。

## 单一 Provider

应用使用 `@ai-sdk/openai@4.0.145` 的 Responses 模型（`ai@7.1.20`），配置 AI_MODEL、AI_API_KEY、可选 AI_BASE_URL。配置可发送工具协议并不意味着真实中转支持，不按模型名称自动推断。不需要独立 Search/Fetch 服务或额外密钥。

| 工具 | 请求和结果协议 | 支持边界 |
|---|---|---|
| webSearch | SDK `openai.tools.webSearch({})` → `tools:[{type:"web_search"}]`、真实 `web_search_call` 和 SDK 来源 | 仅来源元数据是未核验线索 |
| webExtractor | 公开百炼扩展：同一调用同时授权 webSearch；`enable_thinking:true` 与 `{type:"web_extractor"}`；实际 `web_extractor_call` 输出的 status、urls、output，SSE 完成事件 | 官方 SDK 尚无该 item；显式授权的自定义 Responses 请求才经最小 fetch 扩展捕获并过滤未知 item；单一 URL 未截断摘录可核验相应事实，但非独立原文全文。实际用户中转未知 |
| codeInterpreter | SDK `openai.tools.codeInterpreter` → 原生 `code_interpreter`、自动容器、请求禁用容器网络；实际 code_interpreter_call 与 outputs | 不执行本地 Python/Shell、不上传文件，保存受限日志，不自动下载远端图像；官方容器合同与百炼 type-only 描述可能不同，实际中转未验证 |
| readWebpage | 本地受限 HTTP(S) | 只读取明确指定网址，或真实搜索来源最多两条；保留 SSRF、超时、取消；不静默回退 |
| readFile | 当前运行内显式文本附件 | 不访问宿主文件系统、不跨运行、网络工具不混用原始附件 |
| calculator | 确定性有限数值运算 | 不执行代码；旧文档与离线计算仍需 |

公开参考：[OpenAI Provider](https://ai-sdk.dev/providers/ai-sdk-providers/openai)、[Responses Web Search](https://platform.openai.com/docs/guides/tools-web-search)、[Code Interpreter](https://platform.openai.com/docs/guides/tools-code-interpreter)、[百炼网页提取](https://help.aliyun.com/zh/model-studio/web-extractor)、[百炼 Responses 兼容协议](https://help.aliyun.com/zh/model-studio/compatibility-with-openai-responses-api)、[百炼 DeepSeek](https://help.aliyun.com/zh/model-studio/deepseek-api#responses-api)。真实中转站须提供兼容协议，不可依据模型名称或上游接口文档宣称已验证。

## 事实与质量闭环

只有实际 SDK 搜索/解释器调用及匹配工具结果、实际远程提取完成 Item 才记账。来源和网页内容是不可信数据，不能改变节点指令或权限。已经成功读取的本地正文标为 verified，与实际远程工具记录逐项匹配的单 URL 未截断摘录标为 extracted；多 URL 混合、截断、缺少实际内容或不明确归属的来源仍 unverified。Judge 拒绝无实际证据和虚构 URL；要求摘录仅支持所明确陈述的事实，不宣称全文。已有可靠证据而 Writer 引用错误可以有界返工，缺失证据则停止并提示；不自动重放联网/代码执行节点，不绕过审批、恢复及取消机制。

真实 SDK 的步数、输出 Token 预算、本地捕获/记录上限不等同于服务商内部工具次数或全流程硬预算。远程执行和模型请求可能计费；默认不自动重试。无授权不调用收费 API。自动化测试使用本地 HTTP/SSE 协议 fixture 及明确 Mock 评测，不能代表真实模型能力、网页事实或计费结果。

千问平台公开文档进一步给出 [网页抓取](https://platform.qianwenai.com/docs/developer-guides/tool-calling/web-scraping) 的 `goal`（抓取 URL）与 `output`（实际返回内容）：无 urls 时仅接受整个 goal 为单一合法公共 URL；未报告 status 但收到非空实际摘录，只标“已返回摘录”，不称完整成功。即使正常结束也可能为空或返回部分网页；不以模型最终文本替代工具记录。计数按 `tool_usage.<tool>.num_requests`（新协议）或 `usage.x_tools.<tool>.count`（旧协议）读取，SSE 从 response.completed 获取；两者均未报告时未知，不用 output 项数推断。可另显示实际收到的调用/条目数量。

[千问代码解释器](https://platform.qianwenai.com/docs/developer-guides/tool-calling/code-interpreter) 的 Responses 示例只传 tool type 和思考参数，文档还标注与 function calling 互斥。当前使用官方 OpenAI SDK 容器协议并请求禁用容器网络；没有真实响应证明字段兼容，不擅自移除网络约束、不根据模型名称猜测能力；未返回实际代码工具执行结果时拒绝交付。当地端点兼容性必须经过真实用户授权验证。
