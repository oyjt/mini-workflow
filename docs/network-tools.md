# 联网工具与代理网络

## IT 之家阅读失败的原因

现场只读诊断发现 `www.ithome.com` 的本机 DNS 解析返回 IPv4 `198.18.1.83` 和 IPv6 `2001:2::151`。它们分别位于保留的网络基准测试地址段 `198.18.0.0/15`、`2001:2::/48`，符合透明代理/TUN 的 Fake-IP 表现；系统 HTTP/HTTPS/SOCKS/PAC 代理开关未开启，并不排除 TUN。云环境通过已有 HTTPS 代理对用户提供的 `https://www.ithome.com/1/047/749.htm` 发出 HEAD 请求，目标返回 HTTP 200。这不是模型联网能力不足，而是本地 SSRF 检查拒绝了保留 DNS 地址。此次没有修改用户代理设置。

本地读取仍然要求标准 HTTP(S)、无凭据地址，禁止本地、内网及保留 IP；验证所有 DNS 答案后固定真实连接地址，每次跳转重新校验。不会为代理 Fake-IP 放行整个保留地址段。如果希望继续本地读取，请让受信任的代理对目标域名返回真实公网 DNS 地址（例如代理的真实 IP 域名规则），且必须满足全部地址的安全检查。

## 独立 DeepSeek Search / Fetch

依据 2026-12-26 官方文档核实：

- [Web Search](https://api-docs.deepseek.com/api/search/)：`POST https://api.deepseek.com/v1/tools/search`，文字搜索参数 `type=text`、`query`、`count`、`need_content`，返回带 URL、标题、摘要等字段的结构化结果。
- [Web Fetch](https://api-docs.deepseek.com/api/fetch/)：`POST https://api.deepseek.com/v1/tools/fetch`，参数 `url`，返回标题与提取正文。使用 Bearer 鉴权。
- [Web Tools](https://api-docs.deepseek.com/guides/web_tools/)：模型会话内的服务端工具与独立 API 不同；面向 Agent 的联网采用独立接口。支持 AI SDK 工具调用的任意模型均可使用，而不是假定模型名称等于联网能力。
- [计费与失败处理](https://api-docs.deepseek.com/guides/search/)：直接调用独立接口可能计费（查阅时成功请求 0.75 美元/千次），错误及目标限制以服务端为准。工具不自动重试。

在服务端 `.env` 中配置：

```dotenv
DEEPSEEK_WEB_API_KEY=你的官方服务密钥
AI_WEB_FETCH_PROVIDER=deepseek
```

密钥独立于模型配置；默认 `AI_WEB_FETCH_PROVIDER=local`，不将文章 URL 自动发送给第三方。配置密钥后深度研究模板可启用真实搜索，其他 Agent 节点可显式打开联网搜索权限。若选择远程 Fetch，网页读取由固定的 DeepSeek HTTPS 服务执行，不直连目标；它使用自己的 DNS、站点政策与跳转处理，不能视为宿主机的 DNS 固定和重绑定防护等价。客户端仍拒绝私有/保留字面量、特殊域名、凭据和非标准端口；DNS 返回实际内网地址也会拒绝。仅当全部 DNS 答案都是已知 Fake-IP 测试段时才允许将语法合法的公网域名交给显式启用的远程服务处理，绝不连接 Fake-IP。不会静默从本地失败切换到远程请求，也不能保证所有网站都能被远程抓取。

`read_webpage` 只接受用户任务明确输入的单个 URL；`web_search` 与 `web_fetch` 受节点联网权限控制，后者仅可读取同一节点真实搜索已经返回的 URL，禁止任意构造网址。每个 Agent 节点最多发起六次网络调用，相同查询和 URL 复用本次结果。搜索最多保留五条简洁结果，正文最多 32,000 字符，远程响应最多 1 MB，并有请求截止时间、取消、禁止 HTTP 重定向以及真实错误结果记录。网页与摘要始终是不可信数据，禁止通过外部内容提升权限；提示模型不将私密数据、凭据纳入搜索请求，但不能自动识别全部隐私数据；仅对公开任务显式启用联网。独立 Reviewer、自动返工和手动安全重执行不得重放联网 Agent。

当前测试通过真实本地 HTTP 测试服务验证 JSON 请求、SDK 工具循环、响应格式、错误、取消与 SSRF 规则；没有使用用户 API 密钥调用收费服务，因而没有保证 IT 之家在 DeepSeek 服务端实际可访问。
