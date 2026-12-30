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
  const before = (await (await request.get('/api/runs/summary?pageSize=1')).json()).total
  await page.goto('/')
  await page.getByLabel('任务描述').fill('P0_TEST_LENGTH 生成测试工作流')
  await page.getByRole('button', { name: '生成工作流并运行' }).click()
  await expect(page.getByRole('alert')).toContainText('长度限制')
  await expect(page.getByRole('alert')).toContainText('32,768')
  await expect(page.getByRole('alert')).not.toContainText('P0_TEST_SECRET_AUTHORIZATION')
  expect((await (await request.get('/api/runs/summary?pageSize=1')).json()).total).toBe(before)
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
  await page
    .locator('main aside')
    .getByText('模型输出错误', { exact: true })
    .scrollIntoViewIfNeeded()
  await capture(page, 'p0-b-judge-invalid')
  await page.reload()
  await expect(page.getByTestId('verification-status')).toHaveText('验收执行异常')
  await expect(page.getByTestId('verification-progress')).toContainText('1/2')
})

test('网页分析网址与手动原文入口、Tavily 提取失败及独立降级运行', async ({ page, request }) => {
  await page.goto('/')
  const card = page.locator('article').filter({ hasText: '网页分析' })
  await card.getByRole('button', { name: '运行', exact: true }).click()
  await expect(page.getByRole('tab', { name: '文章网址', exact: true })).toBeVisible()
  await page.getByLabel('工作流输入').fill('帮我总结这篇新闻 https://www.ithome.com/1/047/749.htm')
  await page.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('失败')
  const failedId = page.url().split('/').at(-1)!
  const old = (await (await request.get('/api/runs/' + failedId)).json()) as WorkflowRun
  await page.locator('[data-node-id=read]').click()
  await expect(page.locator('main aside')).toContainText('Tavily 未能读取')
  await capture(page, 'tavily-extract-failed')
  await page.getByRole('button', { name: '粘贴原文重试' }).click()
  await expect(
    page.getByText('用户提供原文，未独立联网验证。不会请求来源 URL 或自动启用搜索。'),
  ).toBeVisible()
  await page.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByRole('alert')).toContainText('粘贴正文不能为空')
  await capture(page, 'p0-c-manual-invalid')
  await page.getByLabel('粘贴文章正文').fill('模拟用户提供的新闻原文：DAG 按依赖调度。')
  await page.getByLabel('来源标题（可选）').fill('测试文章')
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0)
  await capture(page, 'p0-c-manual-dialog')
  await page.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  expect(page.url()).not.toContain(failedId)
  const newId = page.url().split('/').at(-1)!
  const next = (await (await request.get('/api/runs/' + newId)).json()) as WorkflowRun
  expect(next.nodes.read?.output).toMatchObject({
    provider: 'manual',
    title: '测试文章',
    url: 'https://www.ithome.com/1/047/749.htm',
  })
  expect(await (await request.get('/api/runs/' + failedId)).json()).toEqual(old)
  await expect(page.getByTestId('verification-status')).toHaveText('验收通过')
  await page.locator('[data-node-id=read]').click()
  await expect(page.locator('main aside')).toContainText('用户提供原文，未独立联网验证')
  await capture(page, 'p0-c-manual-success')
  await page.goto('/')
  await card.getByRole('button', { name: '运行', exact: true }).click()
  await page.getByLabel('工作流输入').fill('https://example.com/article')
  await page.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await expect(page.getByTestId('verification-status')).toHaveText('验收通过')
  await capture(page, 'p0-c-url-success')
})

test('人工核实等待汇合时拒绝缺失字段，确认后恢复真实调度', async ({ page, request }) => {
  const doc = emptyDocument('p0-reconcile-join', '人工核实汇合测试')
  doc.definition.nodes.splice(
    1,
    0,
    {
      ...defaultNode('agent', 'source'),
      timeoutMs: 100,
      config: { prompt: 'P0_RECONCILE_TIMEOUT' },
    },
    defaultNode('approval', 'approval'),
    {
      ...defaultNode('agent', 'report'),
      config: {
        prompt: '生成总结',
        bindings: [{ name: 'evidence', source: 'upstream', nodeId: 'source', path: ['evidence'] }],
      },
    },
  )
  for (const [id, type, title] of [
    ['source', 'agent', '核实源'],
    ['approval', 'approval', '并行审批'],
    ['report', 'agent', '汇合报告'],
  ] as const) {
    doc.meta[id] = { type, title }
    doc.layout.nodes[id] = { x: 100, y: 130 + Object.keys(doc.layout.nodes).length * 100 }
  }
  doc.definition.edges = [
    { from: 'start', to: 'source' },
    { from: 'start', to: 'approval' },
    { from: 'source', to: 'report' },
    { from: 'approval', to: 'report' },
    { from: 'report', to: 'end' },
  ]
  const response = await request.post('/api/runs/draft', { data: { document: doc, input: '任务' } })
  expect(response.status()).toBe(201)
  const run = (await response.json()) as WorkflowRun
  await page.goto('/runs/' + run.id)
  await expect(page.getByTestId('run-status')).toHaveText('需核实')
  await page.locator('[data-node-id=source]').click()
  await page.getByLabel('核实依据').fill('已拿到实际产物')
  await expect(page.getByRole('button', { name: '确认成功' })).toBeDisabled()
  await page.getByLabel('核实输出').fill('null')
  await expect(page.getByRole('button', { name: '确认成功' })).toBeDisabled()
  await page.getByLabel('核实输出').fill('{"text":"实际正文"}')
  await page.getByRole('button', { name: '确认成功' }).click()
  await expect(page.getByRole('alert')).toContainText('evidence')
  await expect(page.getByTestId('run-status')).toHaveText('需核实')
  await capture(page, 'p0-reconcile-join-rejected')
  await page.getByLabel('核实输出').fill('{"text":"实际正文","evidence":[]}')
  await page.getByRole('button', { name: '确认成功' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('已暂停')
  await page.locator('[data-node-id=approval]').click()
  await page.getByRole('button', { name: '批准', exact: true }).click()
  await page.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await capture(page, 'p0-reconcile-join-resumed')
})
