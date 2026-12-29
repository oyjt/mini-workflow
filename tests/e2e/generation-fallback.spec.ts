import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'
test('固定类别细化无效时明确提示可信内置模板，预览不保存，确认后可编辑', async ({
  page,
  request,
}) => {
  await page.goto('/')
  const before = await (await request.get('/api/workflows')).json()
  await page.getByLabel('任务描述').fill('GEN_FALLBACK 生成一篇关于小米汽车的微信公众号文章')
  await page.getByRole('button', { name: '生成工作流并运行' }).click()
  await expect(page.getByLabel('生成工作流预览')).toBeVisible()
  await expect(
    page.getByRole('status').filter({ hasText: '已使用原任务创建内置模板草稿' }),
  ).toBeVisible()
  await expect(page.getByLabel('生成工作流预览').getByText('事实与材料研究')).toBeVisible()
  expect(await (await request.get('/api/workflows')).json()).toHaveLength(before.length)
  if (process.env.STUDIO_SCREENSHOTS) {
    mkdirSync(process.env.STUDIO_SCREENSHOTS, { recursive: true })
    await page.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + '/generation-template-fallback.png',
    })
  }
  await page.getByRole('button', { name: '保存并编辑' }).click()
  await page.waitForURL(/\/workflows\//)
  const after = await (await request.get('/api/workflows')).json()
  expect(after).toHaveLength(before.length + 1)
  const stored = after.find(
    (d: { definition: { id: string } }) => d.definition.id === page.url().split('/').at(-1),
  )
  expect(stored.definition.edges).toHaveLength(13)
  expect(JSON.stringify(stored)).not.toContain('无效细化')
  await expect(page.locator('.react-flow__node')).toHaveCount(8)
})
