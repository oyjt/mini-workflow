# Tavily 联网工具与安全边界

模型仍通过官方 `@ai-sdk/anthropic` / ToolLoopAgent 使用 Anthropic Messages（`AI_MODEL`、`AI_API_KEY`、可选 `AI_BASE_URL`）。联网完全独立于模型供应商：无需中转站透传原生工具，不再发送 Anthropic web_search/web_fetch 或客户端计费标识。

可选服务端环境变量：

```dotenv
# 不填写则使用 Tavily 官方免密访问，免费且有限流；填写密钥则可能消耗额度。
TAVILY_API_KEY=
```

重启服务。设置页仅显示访问模式，不读取或显示密钥。用户明确授权节点后才联网；普通问答、润色、独立 Reviewer 不默认联网。

- `webSearch`：固定官方 HTTPS POST /search，basic 一次检索、最多三条结果，搜索摘要仅线索。
- `webFetch`：固定 POST /extract，最多两条真实来源；明确指定网址时直接 Extract，不重复 Search。服务端按顺序预取并把真实摘录传给模型，不依赖模型主动发工具调用。
- 只发送任务的公开主题或指定 URL，不发送模型生成查询、上游产物、附件正文或凭据。固定端点不跟随重定向；每次 20 秒截止，1 MB 响应上限，继承取消信号，无自动重试。
- URL 使用既有公网语法、标准端口、内网/保留 IP 字面量检查，拒绝包含凭据的 URL。提取只接受用户指定或搜索实际返回的 URL，返回 URL 必须与请求匹配。Tavily 在其网络环境执行抓取，本机不会直连目标，不受本机 Fake-IP DNS 影响；无法独立观察供应商内部 DNS/重定向和抓取隔离，因此不声称验证这些内部行为。旧本地 readWebpage/网页节点保持原 DNS 固定连接、跳转验证和 SSRF 防护，不混用 Tavily。
- 提取单一实际 URL 的非空正文，最多保存 4000 字符，并标明截取。仅实际回执与证据内容严格一致的摘录进入 Verify，不能宣称全文核验或全部事实获证；空/失败/不匹配的回执无证据。部分结果不得冒充其他来源。请求次数与回执持久化；通过 include_usage 请求供应商报告 credits；未报告或失败未取得真实回执时为未知，不用请求次数冒充收费额。
- 旧模型原生联网权限、旧 `webExtractor` 只读识别，不自动授权 Tavily。已有工作流在属性面板明确重新授权（或重新生成），保存后创建新运行。历史快照不修改；无新授权的旧待执行联网运行安全拒绝。成功节点不重复执行，返工只复用先前证据，不重放联网。
- 原文提取失败可从网页分析页选择粘贴正文，明确新建手动原文模板运行，用户原文不等于独立联网核验，手动模板拒绝 URL 读取；不静默回退，不伪造证据。旧本地网页、附件和确定性计算器保留其原权限。

参考：[Tavily Search](https://docs.tavily.com/documentation/api-reference/endpoint/search)、[Extract](https://docs.tavily.com/documentation/api-reference/endpoint/extract)、[Keyless](https://docs.tavily.com/documentation/keyless)。本轮未使用付费模型或真实密钥。


### 来源引用与返工

验收先检查实际读取回执；完全缺少可信来源时停止自动返工。已有真实来源但稿件引用未核验线索或未知网址时，先报告具体引用问题，再检查有效引用是否存在，无须调用验收模型。错误反馈仅展示限长的域名及路径，不复制 URL 查询参数；内部比对仍使用完整网址，不降低验收标准。裸 URL 的英文句末标点可能是合法路径，不能自动删除后判定通过；请使用 Markdown 链接明确边界。返工节点只可删除错误引用或替换已有核验来源；事实不足需明确缺口并请用户补充资料，不重新授权或自动联网。
