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

test('多 Verify 不提前显示整体通过，审批后 Judge 协议异常且刷新一致', async ({ page, request }) => {
  const doc = emptyDocument('p0-verify-aggregate', '多验收状态测试')
  doc.definition.nodes.splice(
    1,
    0,
    { ...defaultNode('task', 'artifact'), config: { value: { text: '正文' }, delayMs: 0 } },
    {
      ...defaultNode('verify', 'v1'),
      config: {
        mode: 'assert',
        source: 'artifact',
        assertions: [{ label: '正文存在', path: ['text'], op: 'exists' }],
      },
    },
    defaultNode('approval', 'approval'),
    {
      ...defaultNode('verify', 'v2'),
      config: { mode: 'judge', source: 'artifact', criteria: ['包含正文'] },
    },
  )
  for (const [id, type, title] of [
    ['artifact', 'task', '正文'],
    ['v1', 'verify', '第一项验收'],
    ['approval', 'approval', '继续验收审批'],
    ['v2', 'verify', '第二项验收'],
  ] as const) {
    doc.meta[id] = { type, title }
    doc.layout.nodes[id] = { x: 100, y: 130 + Object.keys(doc.layout.nodes).length * 100 }
  }
  doc.definition.edges = [
    { from: 'start', to: 'artifact' },
    { from: 'artifact', to: 'v1' },
    { from: 'v1', to: 'approval' },
    { from: 'artifact', to: 'v2' },
    { from: 'approval', to: 'v2' },
    { from: 'v2', to: 'end' },
  ]
  const response = await request.post('/api/runs/draft', {
    data: { document: doc, input: '两项验收' },
  })
  expect(response.status()).toBe(201)
  const run = (await response.json()) as WorkflowRun
  await page.goto('/runs/' + run.id)
  await expect(page.getByTestId('run-status')).toHaveText('待审批')
  await expect(page.getByTestId('verification-status')).toHaveText('验收中')
  await expect(page.getByTestId('verification-progress')).toContainText('1/2')
  await capture(page, 'p0-b-waiting-approval')
  await page.locator('[data-node-id=approval]').click()
  await page.getByRole('button', { name: '批准', exact: true }).click()
  await expect(page.getByTestId('run-status')).toHaveText('失败')
  await expect(page.getByTestId('verification-status')).toHaveText('验收执行异常')
  await page.locator('[data-node-id=v2]').click()
  await expect(page.locator('main aside')).toContainText('模型输出错误')
  await capture(page, 'p0-b-judge-invalid')
  await page.reload()
  await expect(page.getByTestId('verification-status')).toHaveText('验收执行异常')
  await expect(page.getByTestId('verification-progress')).toContainText('1/2')
})
