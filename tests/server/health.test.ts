import { describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.ts'
describe('本地服务器', () => {
  const app = createApp()
  it('返回健康状态', async () => {
    expect(await (await app.request('http://127.0.0.1:3210/api/health')).json()).toEqual({
      status: 'ok',
    })
  })
  it('拒绝非本地 Host 与跨站 Origin', async () => {
    expect((await app.request('http://evil.test/api/health')).status).toBe(403)
    expect(
      (
        await app.request('http://localhost/api/health', {
          headers: { origin: 'https://evil.test' },
        })
      ).status,
    ).toBe(403)
  })
})
