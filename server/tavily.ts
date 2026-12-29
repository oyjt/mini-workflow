import { z } from 'zod'
import { webpageUrl } from './webpage.ts'
import { AgentToolError } from './tools.ts'

const MAX_BYTES = 1_000_000
const MAX_RESULTS = 3
const MAX_EXTRACT = 2
const MAX_EXCERPT = 4000
const usageSchema = z.object({ credits: z.number().finite().nonnegative() }).nullish()
// 固定可信服务入口；用户及模型不能控制请求主机、路径或请求头。
async function request(path: 'search' | 'extract', body: object, signal: AbortSignal) {
  const key = process.env.TAVILY_API_KEY?.trim()
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
  try {
    const response = await fetch('https://api.tavily.com/' + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { Authorization: 'Bearer ' + key } : { 'X-Tavily-Access-Mode': 'keyless' }),
      },
      body: JSON.stringify(body),
      signal: deadline,
      redirect: 'error',
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new AgentToolError(
        response.status === 429
          ? 'Tavily 限流或额度不足，请稍后新建运行'
          : response.status === 401 || response.status === 403
            ? 'Tavily 未授权，请检查服务端 API Key 或免密模式限制'
            : 'Tavily 请求失败（HTTP ' + response.status + '）',
      )
    }
    const reader = response.body?.getReader()
    if (!reader) throw new AgentToolError('Tavily 返回空响应')
    let bytes = 0
    const decoder = new TextDecoder()
    let json = ''
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > MAX_BYTES) throw new AgentToolError('Tavily 响应超过安全大小限制')
        json += decoder.decode(value, { stream: true })
      }
      json += decoder.decode()
      return JSON.parse(json) as unknown
    } finally {
      await reader.cancel().catch(() => undefined)
    }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof AgentToolError) throw error
    throw new AgentToolError(deadline.aborted ? 'Tavily 请求超时' : 'Tavily 网络或响应格式异常')
  }
}

function publicUrl(value: string) {
  const url = webpageUrl(value)
  if (
    [...url.searchParams.keys()].some((k) =>
      /token|key|secret|password|signature|auth|credential/i.test(k),
    )
  )
    throw new AgentToolError('不允许向联网服务发送含凭据的 URL')
  return url.href
}

export function publicTask(input: unknown) {
  const task =
    typeof input === 'string'
      ? input
      : input && typeof input === 'object' && 'task' in input && typeof input.task === 'string'
        ? input.task
        : input && typeof input === 'object' && 'url' in input && typeof input.url === 'string'
          ? input.url
          : ''
  if (
    /\b(?:sk-[\w-]{12,}|tvly-[\w-]{12,}|Bearer\s+[\w.-]{12,}|(?:api[_ -]?key|password|secret)\s*[:=])/i.test(
      task,
    )
  )
    throw new AgentToolError('任务疑似包含凭据，禁止发送至联网服务')
  const matches: string[] = task.match(/https?:\/\/[^\s<>'"（）()\]，。；！？]+/gi) ?? []
  if (input && typeof input === 'object' && 'url' in input && typeof input.url === 'string')
    matches.push(input.url)
  const urls = [...new Set(matches.map(publicUrl))]
  if (urls.length > MAX_EXTRACT) throw new AgentToolError('每个节点最多读取两个公开网址')
  return { query: task.trim().slice(0, 400), urls }
}

// 摘要只能作为线索；只有实际 Extract 回执中的单 URL 非空正文才作为摘录证据。
export async function tavilySearch(query: string, signal: AbortSignal) {
  if (!query) throw new AgentToolError('缺少明确的公开检索主题')
  const parsed = z
    .object({
      results: z.array(
        z.object({
          url: z.string(),
          title: z.string().optional(),
          content: z.string().optional(),
        }),
      ),
      usage: z.unknown().optional(),
    })
    .safeParse(
      await request(
        'search',
        {
          query,
          search_depth: 'basic',
          max_results: MAX_RESULTS,
          include_answer: false,
          include_raw_content: false,
          include_images: false,
          include_usage: true,
        },
        signal,
      ),
    )
  if (!parsed.success) throw new AgentToolError('Tavily 搜索返回无效结果')
  const result = new Map<string, { url: string; title: string; summary: string }>()
  for (const row of parsed.data.results.slice(0, MAX_RESULTS)) {
    try {
      const url = publicUrl(row.url)
      result.set(url, {
        url,
        title: row.title?.slice(0, 300) ?? '',
        summary: row.content?.slice(0, 1000) ?? '',
      })
    } catch {
      /* 非公开地址不是有效线索。 */
    }
  }
  if (!result.size) throw new AgentToolError('Tavily 搜索未返回可用公开来源')
  return {
    results: [...result.values()],
    credits: usageSchema.safeParse(parsed.data.usage).data?.credits ?? null,
  }
}

export async function tavilyExtract(urls: string[], signal: AbortSignal) {
  if (!urls.length || urls.length > MAX_EXTRACT)
    throw new AgentToolError('Tavily 提取仅接受一至两个公开网址')
  const permitted = new Set(urls.map(publicUrl))
  const parsed = z
    .object({
      results: z.array(z.object({ url: z.string(), raw_content: z.string().nullish() })),
      failed_results: z.array(z.object({ url: z.string() })).optional(),
      usage: z.unknown().optional(),
    })
    .safeParse(
      await request(
        'extract',
        {
          urls: [...permitted],
          extract_depth: 'basic',
          format: 'markdown',
          include_usage: true,
        },
        signal,
      ),
    )
  if (!parsed.success) throw new AgentToolError('Tavily 提取返回无效结果')
  const results = new Map<string, { url: string; excerpt: string; shortened: boolean }>()
  const failed = new Set(
    parsed.data.failed_results?.flatMap((row) => {
      try {
        return [publicUrl(row.url)]
      } catch {
        return []
      }
    }),
  )
  for (const row of parsed.data.results) {
    try {
      const url = publicUrl(row.url)
      const full = row.raw_content?.trim()
      if (!permitted.has(url) || failed.has(url) || !full || results.has(url)) continue
      // 只保存可定位的摘录，明确是否对供应商返回的原始内容做了本地截短。
      results.set(url, {
        url,
        excerpt: full.slice(0, MAX_EXCERPT),
        shortened: full.length > MAX_EXCERPT,
      })
    } catch {
      /* 绝不将未授权、无归属的文本作为来源。 */
    }
  }
  return {
    results: [...results.values()],
    failed: [...permitted].filter((url) => !results.has(url)),
    credits: usageSchema.safeParse(parsed.data.usage).data?.credits ?? null,
  }
}
