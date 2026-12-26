import { EventEmitter } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'
import { readArticle } from '../../server/webpage.ts'
const mocks = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }))
vi.mock('node:dns/promises', () => ({ lookup: mocks.lookup }))
vi.mock('node:https', () => ({ request: mocks.request }))
beforeEach(() => {
  mocks.lookup.mockReset()
  mocks.request.mockReset()
})
function response(status: number, headers: Record<string, string>, html = '') {
  mocks.request.mockImplementationOnce(
    (
      _url: URL,
      options: {
        lookup: (
          host: string,
          options: object,
          cb: (err: null, address: string, family: number) => void,
        ) => void
      },
      cb: (res: EventEmitter) => void,
    ) => {
      options.lookup('public.example', {}, (_err, address, family) => {
        expect(address).toBe('1.1.1.1')
        expect(family).toBe(4)
      })
      const req = Object.assign(new EventEmitter(), {
        end: () =>
          queueMicrotask(() => {
            const res = Object.assign(new EventEmitter(), {
              statusCode: status,
              headers,
              destroy: () => {},
            })
            cb(res)
            res.emit('data', Buffer.from(html))
            res.emit('end')
          }),
      })
      return req
    },
  )
}
it('公网读取固定已校验 IP，真实提取正文并保留截断标记，内网重定向不发起连接', async () => {
  const signal = new AbortController().signal
  mocks.lookup.mockResolvedValueOnce([{ address: '1.1.1.1', family: 4 }])
  response(
    200,
    { 'content-type': 'text/html' },
    '<title>新闻</title><article>' + '文'.repeat(33000) + '</article>',
  )
  const article = await readArticle('https://public.example/article', signal)
  expect(article).toMatchObject({
    url: 'https://public.example/article',
    title: '新闻',
    provider: 'local',
    truncated: true,
  })
  expect(article.text).toHaveLength(32000)
  mocks.lookup
    .mockResolvedValueOnce([{ address: '1.1.1.1', family: 4 }])
    .mockResolvedValueOnce([{ address: '192.168.1.1', family: 4 }])
  response(302, { location: 'https://private.example' })
  await expect(readArticle('https://public.example/article', signal)).rejects.toMatchObject({
    kind: 'blocked_address',
  })
  expect(mocks.request).toHaveBeenCalledTimes(2)
})
it('Fake-IP、DNS故障、非支持响应、空正文和超时明确分类，无原始错误泄露', async () => {
  const signal = new AbortController().signal
  mocks.lookup.mockResolvedValueOnce([{ address: '198.18.1.83', family: 4 }])
  await expect(readArticle('https://www.ithome.com/1/047/749.htm', signal)).rejects.toMatchObject({
    kind: 'fake_ip',
    message: expect.stringContaining('Fake-IP'),
  })
  expect(mocks.request).not.toHaveBeenCalled()
  mocks.lookup.mockRejectedValueOnce(Error('secret DNS provider response'))
  await expect(readArticle('https://public.example', signal)).rejects.toMatchObject({
    kind: 'dns_error',
    message: expect.not.stringContaining('secret'),
  })
  mocks.lookup.mockResolvedValue([{ address: '1.1.1.1', family: 4 }])
  response(200, { 'content-type': 'image/png' })
  await expect(readArticle('https://public.example', signal)).rejects.toMatchObject({
    kind: 'unsupported_content',
  })
  response(200, { 'content-type': 'text/html' }, '<script>不可执行</script>')
  await expect(readArticle('https://public.example', signal)).rejects.toMatchObject({
    kind: 'empty_body',
  })
  const timeout = new AbortController()
  const spy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
  try {
    mocks.lookup.mockReturnValueOnce(new Promise(() => {}))
    const pending = readArticle('https://public.example', signal)
    timeout.abort(new DOMException('测试超时', 'TimeoutError'))
    await expect(pending).rejects.toMatchObject({ kind: 'timeout' })
  } finally {
    spy.mockRestore()
  }
})
