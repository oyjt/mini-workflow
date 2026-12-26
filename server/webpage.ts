import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import ipaddr from 'ipaddr.js'
import { load } from 'cheerio'
import { z } from 'zod'
import type { JsonValue } from '../src/types.ts'

export class WebpageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WebpageError'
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
export const MAX_TEXT = 32_000

/** 只允许 HTTP(S) 公网文章、标准端口，避免内网与凭据访问。 */
export function webpageUrl(value: string): URL {
  if (value.length > 8192) throw new WebpageError('网页地址过长')
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port)
    throw new WebpageError('仅支持标准端口、不含账号密码的 HTTP(S) 网页')
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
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
    throw new WebpageError('不允许读取本机、内网或保留 IP 地址')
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
  if (addresses.some(isBenchmarkAddress))
    throw new WebpageError(
      'DNS 返回保留测试地址（可能是代理 Fake-IP）。请配置域名真实 DNS 解析，或显式启用 DeepSeek Fetch；不会连接保留 IP。',
    )
  if (!addresses.length || addresses.some((address) => !isPublicAddress(address)))
    throw new WebpageError('不允许读取本机、内网或保留 IP 地址')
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
  if (!source) throw new WebpageError('网页没有可读取正文（可能需要登录或 JavaScript）')
  return { url, title, text: source.slice(0, MAX_TEXT), truncated: source.length > MAX_TEXT }
}

export type ReadArticle = (
  url: string,
  signal: AbortSignal,
) => Promise<ReturnType<typeof extractArticle> & { provider?: 'deepseek' | 'local' }>

/** DNS 查询结果固定到真实连接；每次跳转重新检验，不跟随内网重定向。 */
export const readArticle: ReadArticle = async (input, signal) => {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
  let url = webpageUrl(input)
  for (let hop = 0; hop <= 3; hop++) {
    deadline.throwIfAborted()
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const addresses = await abortable(lookup(host, { all: true, verbatim: true }), deadline)
    deadline.throwIfAborted()
    validatePublicAddresses(addresses.map((entry) => entry.address))
    const address = addresses.find((entry) => entry.family === 4) ?? addresses[0]!
    const result = await new Promise<{ redirect: string } | { html: string }>((resolve, reject) => {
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
            reject(Error('网页请求失败或不支持的内容类型（HTTP ' + status + '）'))
            return
          }
          const chunks: Buffer[] = []
          let bytes = 0
          res.on('data', (chunk: Buffer) => {
            bytes += chunk.length
            if (bytes > MAX_BYTES) {
              res.destroy(Error('网页内容超过 1 MB 限制'))
            } else chunks.push(chunk)
          })
          res.on('error', reject)
          res.on('end', () => resolve({ html: Buffer.concat(chunks).toString('utf8') }))
        },
      )
      req.on('error', reject)
      req.end()
    })
    if ('html' in result) return { ...extractArticle(result.html, url.href), provider: 'local' }
    url = webpageUrl(new URL(result.redirect, url).href)
  }
  throw new WebpageError('网页跳转次数超限')
}

export function inputUrl(input: JsonValue): string {
  const matches =
    typeof input === 'string' ? input.match(/https?:\/\/[^\s<>"'，。；！？]+/gi) : undefined
  const raw =
    typeof input === 'string'
      ? matches?.length === 1
        ? matches[0]
        : undefined
      : z.object({ url: z.string() }).safeParse(input).data?.url
  if (!raw) throw new WebpageError('请输入文章网址，例如 https://example.com/article')
  return webpageUrl(raw.trim()).href
}
