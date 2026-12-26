import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import ipaddr from 'ipaddr.js'
import { load } from 'cheerio'
import { z } from 'zod'
import { MAX_ARTICLE_TEXT, manualArticleSchema, isManualArticleInput } from '../studio/web-input.ts'
import type { JsonValue } from '../src/types.ts'

type WebpageErrorKind =
  | 'invalid_input'
  | 'blocked_address'
  | 'fake_ip'
  | 'dns_error'
  | 'timeout'
  | 'unsupported_content'
  | 'empty_body'
  | 'request_error'
  | 'too_large'
  | 'redirect_limit'
export class WebpageError extends Error {
  readonly kind: WebpageErrorKind
  constructor(message: string, kind: WebpageErrorKind = 'request_error') {
    super(message)
    this.name = 'WebpageError'
    this.kind = kind
  }
}

/** DNS 查询本身不能取消；取消时立即结束本次等待，且绝不发起目标连接。 */
export async function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  let cancel: (() => void) | undefined
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
  })
  try {
    return await Promise.race([promise, aborted])
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel)
  }
}

const MAX_BYTES = 1_000_000
export const MAX_TEXT = MAX_ARTICLE_TEXT
const fakeIpMessage =
  'DNS 返回保留测试地址（可能是代理 Fake-IP）。请配置域名真实 DNS 解析；不会连接保留 IP。可粘贴正文创建新运行。原生搜索并非指定网页正文读取。'

/** 只允许 HTTP(S) 公网文章、标准端口，避免内网与凭据访问。 */
export function webpageUrl(value: string): URL {
  if (value.length > 8192) throw new WebpageError('网页地址过长', 'invalid_input')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new WebpageError('网页地址格式无效，请输入公开 HTTP(S) 网址', 'invalid_input')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port)
    throw new WebpageError('仅支持标准端口、不含账号密码的 HTTP(S) 网页', 'invalid_input')
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
  if (isIP(host) && isBenchmarkAddress(host)) throw new WebpageError(fakeIpMessage, 'fake_ip')
  // URL 会归一化非常规十进制/十六进制 IPv4，必须在归一化后验证。
  if (
    isIP(host)
      ? !isPublicAddress(host)
      : !host.includes('.') ||
        /(?:^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|onion)$/.test(
          host,
        ) ||
        /(?:^|\.)arpa$/.test(host)
  )
    throw new WebpageError(
      '不允许读取本机、内网或保留 IP 地址；请使用公开网址或粘贴正文',
      'blocked_address',
    )
  url.hash = ''
  return url
}
export function isBenchmarkAddress(value: string): boolean {
  try {
    const ip = ipaddr.process(value)
    return ip.kind() === 'ipv4'
      ? (ip as ipaddr.IPv4).match(ipaddr.IPv4.parse('198.18.0.0'), 15)
      : (ip as ipaddr.IPv6).match(ipaddr.IPv6.parse('2001:2::'), 48)
  } catch {
    return false
  }
}
export function isPublicAddress(value: string): boolean {
  try {
    const ip = ipaddr.process(value)
    return ip.range() === 'unicast' && !isBenchmarkAddress(value)
  } catch {
    return false
  }
}

/** 不允许任何保留地址用于实际直连。代理 Fake-IP 仅提示配置方式，不放行地址。 */
export function validatePublicAddresses(addresses: string[]) {
  if (addresses.some(isBenchmarkAddress)) throw new WebpageError(fakeIpMessage, 'fake_ip')
  if (!addresses.length)
    throw new WebpageError('域名未解析出地址，请检查 DNS 或粘贴正文', 'dns_error')
  if (addresses.some((address) => !isPublicAddress(address)))
    throw new WebpageError(
      '不允许读取本机、内网或保留 IP 地址；请使用公开网址或粘贴正文',
      'blocked_address',
    )
}

/** 正文仅作为文本处理，不执行页面脚本，也不把 HTML 交给模型。 */
export function extractArticle(html: string, url: string) {
  const $ = load(html)
  const title = ($('title').first().text() || $('h1').first().text()).trim().slice(0, 300)
  $('script,style,noscript,nav,header,footer,aside,form,iframe,svg,[hidden]').remove()
  const article = $('article').first()
  const main = $('main').first()
  const container = article.length ? article : main.length ? main : $('body')
  container.find('p,h1,h2,h3,h4,li,br,pre,blockquote').before('\n')
  const source = container
    .text()
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim()
  if (!source)
    throw new WebpageError(
      '网页没有足够可读取正文（可能需要登录或 JavaScript），请粘贴原文',
      'empty_body',
    )
  return { url, title, text: source.slice(0, MAX_TEXT), truncated: source.length > MAX_TEXT }
}

export type ReadArticle = (
  url: string,
  signal: AbortSignal,
) => Promise<ReturnType<typeof extractArticle> & { provider?: 'local' }>

/** DNS 查询结果固定到真实连接；每次跳转重新检验，不跟随内网重定向。 */
export const readArticle: ReadArticle = async (input, signal) => {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
  try {
    let url = webpageUrl(input)
    for (let hop = 0; hop <= 3; hop++) {
      deadline.throwIfAborted()
      const host = url.hostname.replace(/^\[|\]$/g, '')
      const addresses = await abortable(
        lookup(host, { all: true, verbatim: true }),
        deadline,
      ).catch(() => {
        deadline.throwIfAborted()
        throw new WebpageError('域名 DNS 解析失败，请检查网络或粘贴正文', 'dns_error')
      })
      deadline.throwIfAborted()
      validatePublicAddresses(addresses.map((entry) => entry.address))
      const address = addresses.find((entry) => entry.family === 4) ?? addresses[0]!
      const result = await new Promise<{ redirect: string } | { html: string }>(
        (resolve, reject) => {
          const makeRequest = url.protocol === 'https:' ? httpsRequest : httpRequest
          const req = makeRequest(
            url,
            {
              signal: deadline,
              agent: false,
              // 在校验 DNS 后使用同一个固定地址，避免重绑定。
              family: address.family,
              lookup: (_hostname, _options, cb) => cb(null, address.address, address.family),
              headers: {
                Accept: 'text/html,text/plain',
                'User-Agent': 'mini-workflow/0.6',
                'Accept-Encoding': 'identity',
              },
            },
            (res) => {
              const status = res.statusCode ?? 0
              if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
                res.destroy()
                resolve({ redirect: res.headers.location })
                return
              }
              const media = res.headers['content-type'] ?? ''
              if (
                status < 200 ||
                status >= 300 ||
                !/^(text\/html|text\/plain|application\/xhtml\+xml)(;|$)/i.test(media)
              ) {
                res.destroy()
                reject(
                  status < 200 || status >= 300
                    ? new WebpageError(
                        '网页请求失败（HTTP ' + status + '），请检查网页是否可访问或粘贴正文',
                        'request_error',
                      )
                    : new WebpageError('不支持该网页内容类型，请粘贴正文', 'unsupported_content'),
                )
                return
              }
              const chunks: Buffer[] = []
              let bytes = 0
              res.on('data', (chunk: Buffer) => {
                bytes += chunk.length
                if (bytes > MAX_BYTES) {
                  res.destroy(
                    new WebpageError('网页内容超过 1 MB 限制，请粘贴必要正文', 'too_large'),
                  )
                } else chunks.push(chunk)
              })
              res.on('error', reject)
              res.on('end', () => resolve({ html: Buffer.concat(chunks).toString('utf8') }))
            },
          )
          req.on('error', reject)
          req.end()
        },
      )
      if ('html' in result) return { ...extractArticle(result.html, url.href), provider: 'local' }
      let redirect: URL
      try {
        redirect = new URL(result.redirect, url)
      } catch {
        throw new WebpageError('网页跳转地址无效', 'invalid_input')
      }
      url = webpageUrl(redirect.href)
    }
    throw new WebpageError('网页跳转次数超限，请粘贴正文', 'redirect_limit')
  } catch (error) {
    signal.throwIfAborted()
    if (deadline.aborted) throw new WebpageError('网页读取超时，请检查网络或粘贴正文', 'timeout')
    if (error instanceof WebpageError) throw error
    throw new WebpageError('网页请求失败，请检查网络或粘贴正文', 'request_error')
  }
}

export function inputUrl(input: JsonValue): string {
  if (
    input &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    ('source' in input || 'text' in input)
  ) {
    if (input.source !== 'url' || 'text' in input)
      throw new WebpageError('文章输入模式不明确，请选择网址或粘贴正文', 'invalid_input')
  }
  const matches =
    typeof input === 'string' ? input.match(/https?:\/\/[^\s<>"'，。；！？]+/gi) : undefined
  const raw =
    typeof input === 'string'
      ? matches?.length === 1
        ? matches[0]
        : undefined
      : z.object({ url: z.string() }).safeParse(input).data?.url
  if (!raw)
    throw new WebpageError(
      '请输入一个公开文章网址，例如 https://example.com/article，或粘贴正文',
      'invalid_input',
    )
  return webpageUrl(raw.trim()).href
}

export async function readWorkflowArticle(
  input: JsonValue,
  reader: ReadArticle,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (isManualArticleInput(input)) {
    const parsed = manualArticleSchema.safeParse(input)
    if (!parsed.success)
      throw new WebpageError(
        '粘贴正文不能为空或超过 32,000 字符，且不能混用其他输入字段',
        'invalid_input',
      )
    const value = parsed.data
    // 仅校验可选来源元数据的 URL 语法和地址类型，不做 DNS/HTTP。
    const url = value.url ? webpageUrl(value.url).href : ''
    return {
      url,
      title: value.title ?? '用户提供原文',
      text: value.text,
      truncated: false,
      provider: 'manual' as const,
      sourceNote: '用户提供原文，未独立联网验证',
      task: value.task ?? '总结用户提供的原文',
    }
  }
  const url = inputUrl(input)
  try {
    return {
      ...(await reader(url, signal)),
      provider: 'local' as const,
      sourceNote: '本地 HTTP(S) 网页读取',
      task: input,
    }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof WebpageError) throw error
    throw new WebpageError('网页读取失败，请检查网络或粘贴正文', 'request_error')
  }
}
