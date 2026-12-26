import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { defaultNode, emptyDocument } from '../../studio/document.ts'
import type { WorkflowRun } from '../../src/types.ts'

async function capture(page: Page, name: string) {
  const folder = process.env.STUDIO_SCREENSHOTS
  if (!folder) return
  mkdirSync(folder, { recursive: true })
  await page.screenshot({ path: folder + '/' + name + '.png' })
}

test('生成与 Agent 输出截断显示安全预算提示且不接受产物', async ({ page, request }) => {
  const before = (await (await request.get('/api/runs')).json()) as WorkflowRun[]
  await page.goto('/')
  await page.getByLabel('任务描述').fill('P0_TEST_LENGTH 生成测试工作流')
  await page.getByRole('button', { name: '生成工作流并运行' }).click()
  await expect(page.getByRole('alert')).toContainText('长度限制')
  await expect(page.getByRole('alert')).toContainText('32,768')
  await expect(page.getByRole('alert')).not.toContainText('P0_TEST_SECRET_AUTHORIZATION')
  expect(await (await request.get('/api/runs')).json()).toHaveLength(before.length)
  await capture(page, 'p0-a-generation-length')
  const doc = emptyDocument('p0-length', 'Agent 长度限制测试')
  doc.definition.nodes.splice(1, 0, {
    ...defaultNode('agent', 'agent'),
    config: { prompt: 'P0_TEST_LENGTH' },
  })
  doc.meta.agent = { type: 'agent', title: '输出测试' }
  doc.layout.nodes.agent = { x: 100, y: 150 }
  doc.definition.edges = [
    { from: 'start', to: 'agent' },
    { from: 'agent', to: 'end' },
  ]
  const response = await request.post('/api/runs/draft', { data: { document: doc, input: '任务' } })
  expect(response.status()).toBe(201)
  const run = (await response.json()) as WorkflowRun
  await page.goto('/runs/' + run.id)
  await expect(page.getByTestId('run-status')).toHaveText('失败')
  await page.locator('[data-node-id=agent]').click()
  await expect(page.locator('main aside')).toContainText('输出长度限制')
  await expect(page.locator('main aside')).toContainText('当前预算：32,768')
  await expect(page.locator('main aside')).not.toContainText('P0_TEST_SECRET_AUTHORIZATION')
  await capture(page, 'p0-a-agent-length')
})
