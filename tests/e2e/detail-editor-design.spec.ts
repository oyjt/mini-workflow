import { expect, test } from '@playwright/test'
import type { WorkflowRun } from '../../src/types.ts'
import { documentSchema } from '../../studio/document.ts'
import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'

async function capture(page: Page, name: string) {
  const folder = process.env.STUDIO_SCREENSHOTS
  if (!folder) return
  mkdirSync(folder, { recursive: true })
  await page.screenshot({ path: folder + '/' + name + '.png' })
}

test('设计稿对应的编辑器、纵向节点、属性标签和执行详情', async ({ page, request }) => {
  const response = await request.get('/api/templates/knowledge')
  const template = documentSchema.parse(await response.json())
  expect(template.layout.direction).toBe('TB')
  const created = await request.post('/api/workflows', { data: template })
  expect(created.status()).toBe(201)
  const doc = documentSchema.parse(await created.json())
  await page.goto('/workflows/' + doc.definition.id)
  await expect(page.locator('.react-flow__node')).toHaveCount(5)
  await expect
    .poll(() =>
      page.locator('.react-flow').evaluate((canvas) => {
        const box = canvas.getBoundingClientRect()
        const nodes = Array.from(canvas.querySelectorAll('.react-flow__node')).map((item) =>
          item.getBoundingClientRect(),
        )
        const left = Math.min(...nodes.map((item) => item.left))
        const right = Math.max(...nodes.map((item) => item.right))
        return Math.abs((left + right) / 2 - (box.left + box.right) / 2)
      }),
    )
    .toBeLessThan(50)
  await page.locator('.react-flow__node[data-id="summary"]').click()
  await expect(page.getByRole('button', { name: '基础配置', exact: true })).toBeVisible()
  await expect(page.getByLabel('系统提示词')).toBeVisible()
  await page.getByRole('button', { name: '输入输出', exact: true }).click()
  await expect(page.getByLabel('字段绑定 (JSON)')).toBeVisible()
  await page.getByRole('button', { name: '高级', exact: true }).click()
  await expect(page.getByLabel('输出 Token 上限')).toBeVisible()
  await page.getByRole('button', { name: '基础配置', exact: true }).click()
  await capture(page, 'design-editor')
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  await expect(page.getByText('当前工作流暂无执行记录。', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: '编辑', exact: true }).click()

  const started = await request.post('/api/workflows/' + doc.definition.id + '/runs', {
    data: { version: doc.version, input: 'https://example.com/article' },
  })
  expect(started.status()).toBe(201)
  const run = (await started.json()) as WorkflowRun
  await page.goto('/runs/' + run.id)
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await expect(page.getByRole('heading', { name: '运行详情' })).toBeVisible()
  await expect(page.getByText('总 Token', { exact: true })).toBeVisible()
  await expect(page.getByText('质量验收', { exact: true })).toBeVisible()
  await expect(page.locator('[data-node-id]')).toHaveCount(3)
  await expect(page.getByRole('heading', { name: '最终结果' })).toBeVisible()
  await expect(
    page.locator('main article').filter({ has: page.locator('[data-node-id=summary]') }),
  ).toContainText(/正文 .+ 字/)
  await expect(
    page.locator('main article').filter({ has: page.locator('[data-node-id=verify]') }),
  ).toContainText('通过（1/1 项）')
  await capture(page, 'design-run-detail')
  await page.getByRole('button', { name: '原始输出 (JSON)', exact: true }).click()
  await expect(page.locator('main aside pre').filter({ hasText: '示例文章总结' })).toBeVisible()
  await capture(page, 'design-run-json')
  await page.getByRole('button', { name: '预览 (Markdown)', exact: true }).click()
  await expect(
    page.getByText('示例文章总结：DAG 节点在依赖满足时运行。', { exact: true }),
  ).toBeVisible()
})
