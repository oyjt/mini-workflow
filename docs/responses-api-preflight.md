# Responses API 统一：实施前审查

基线 main `5710c16c663c115b2a4ec43140c1ddbd10a58db0`，之前工具质量改造已合并，检查无开放 PR。独立 `feature/responses-api`。项目 AI SDK 7.1.20、`@ai-sdk/openai-compatible` 3.0.112、Node>=22.18.0。使用 Node22.23.2 锁定安装和 `pnpm check` 基线通过。所有验证使用独立 checkout 与临时 SQLite，不读取真实配置或调用付费模型。

## 实际源代码和协议边界

- `server/models.ts` 创建 OpenAI-compatible Chat 模型，特殊 `AI_GATEWAY_API_KEY` 模型字符串分支及 `AI_STRUCTURED_OUTPUTS`；推理调用发送 Chat 专用 `enable_search/include_tool_usage`。改用 `createOpenAI({baseURL,apiKey}).responses(modelId)`，去 Gateway/string/Chat 参数；兼容 JSON 解析只有在实际需要时保留，不启用双协议。原模型白名单、每次输出上限/模型覆盖、服务端密钥保护保持。
- `server/ai.ts` 生成用 generateText/Output.object；Agent ToolLoopAgent.generate 处理工具循环、步骤、用量、取消；原生搜索通过 Chat 原始响应统计和 source/annotation，另有显式授权的本地 `read_webpage`、附件读取和 calculator。`server/verify.ts` Judge 证据门槛及实际出处校验，`rework.ts` 禁止联网重放、冻结预算/模型、保留审批/谱系。DAG Core、SQLite/事件流、审批不改。
- 实查 npm 发布 `@ai-sdk/openai@4.0.145`（依赖 @ai-sdk/provider 4.0.43、provider-utils 5.0.99，与锁定 AI SDK v7 版本同代），下载实际 npm tarball 源码。官方 [OpenAI provider](https://ai-sdk.dev/providers/ai-sdk-providers/openai)、[Responses API](https://ai-sdk.dev/cookbook/guides/openai-responses)。`src/openai-tools.ts` 有 webSearch、codeInterpreter；`src/responses/openai-responses-language-model.ts` 支持 `web_search_call`（providerExecuted、tool-result、实际 source）、`code_interpreter_call`（实际日志输出）、Responses SSE 事件转换，自动加入 `web_search_call.action.sources` 和 `code_interpreter_call.outputs`；实际源码未找到 `web_extractor` 定义或 Item/SSE 解析。官方 custom/function tool 不是任意中转远程工具，不以请求注入冒充成功。
- **此前用户中转站 Responses API 支持三工具的陈述是待实测信息；未提供中转站文档/脱敏请求响应或 SSE，也未授权付费调用。** 能测试官方 SDK 标准 Responses 协议（本地 HTTP/SSE fixture，非真实中转站或模型活动），不能宣称该中转站支持或远程网页能穿透 Fake-IP。web_extractor 需中转端真实工具声明、参数、输出 Item（成功/失败、网页正文、URL、截断/元数据）、SSE item.added/done/delta/completed/error 样例；该项保持明确阻塞，不拼猜测 JSON、不假装 function tool、不重写 Provider。

## 按阶段实施

A：替换 Provider 及锁定依赖，删 Chat 专用参数/配置；验证真实本地 Responses 请求、文本、结构化、SDK 流式及函数调用，保持模型错误分类、安全取消。B：官方 provider tools（WebSearch、CodeInterpreter）在明确权限下接入实际 providerExecuted call/result/source，工具失败或未调用不视为成功。WebExtractor 未知协议阶段暂停；保留当前实际有用途的本地读取、Cheerio、文本附件与确定性计算，明确限制，不以未经验证的远程能力取代。C：真实搜索来源仅线索，只有实际读取原文或明确用户资料可作为相应证据；保持 Verify/有界返工，不伪造事实或 Token，不重复远程工具/副作用，不释放原权限；已有系统没有工作流累计 Token 硬预算，不能虚称实现。D：生成与页面工具配置明确远程可用/未知、本地保留边界；模型不支持提示。E：完整安装/check/真实 Chromium 以及本地实际协议 fixture，真实模型、真实搜索/代码执行/网页远程提取与 Fake-IP 待用户配置授权；报告清楚区分。使用独立分支及分阶段提交，最终只开 PR 等审核，不合并/发版。

> 实施后补充：B 阶段找到百炼公开 Responses 网页提取合同；D 阶段用户进一步提供千问官方网页抓取/SSE 文档及示例。基于这些真实公开协议已实现有限 fetch 扩展并完成本地真实 HTTP/SSE SDK 测试，先前协议文档缺失本身已解除；真实用户中转及收费工具仍未获授权测试。详见 [最终报告](responses-api-report.md)。
