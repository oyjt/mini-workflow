import { choose } from './select.ts'
import { expect, test } from '@playwright/test'
import { emptyDocument, defaultNode } from '../../studio/document.ts'
import type { WorkflowRun } from '../../src/types.ts'

test('首页按照设计排列正式模板并使用真实生成预览确认', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
  await expect(page.locator('article h3')).toHaveText([
    '深度研究',
    '软件开发',
    '代码审查',
    '内容生产',
    '网页分析',
    '技术方案评估',
  ])
  const before = (await (await request.get('/api/runs/summary?pageSize=1')).json()).total
  await page.getByLabel('任务描述').fill('帮我总结新闻 https://example.com/article')
  await page.getByRole('button', { name: '生成工作流并运行' }).click()
  await expect(page.getByLabel('生成工作流预览')).toBeVisible()
  expect((await (await request.get('/api/runs/summary?pageSize=1')).json()).total).toBe(before)
  await page.getByRole('button', { name: '确认并执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  const id = page.url().split('/').at(-1)!
  await page.goto('/')
  await expect(
    page.getByRole('link', { name: '帮我总结新闻 https://example.com/article' }),
  ).toHaveAttribute('href', '/runs/' + id)
})

test('运行表格真实筛选、分页、操作菜单及冻结快照重跑', async ({ page, request }) => {
  const doc = emptyDocument('alignment_table', '设计对齐专用流程')
  for (let index = 0; index < 12; index++) {
    const response = await request.post('/api/runs/draft', {
      data: { document: doc, input: '设计对齐任务 ' + index },
    })
    expect(response.status()).toBe(201)
  }
  await page.goto('/runs')
  await page.getByLabel('搜索任务名称或工作流').fill('设计对齐任务')
  await choose(page.getByLabel('工作流筛选'), '设计对齐专用流程')
  await expect(page.locator('tbody tr')).toHaveCount(10)
  await page.getByRole('button', { name: '下一页' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(2)
  await choose(page.getByLabel('每页条数'), '20')
  await expect(page.locator('tbody tr')).toHaveCount(12)
  await page.getByLabel('开始日期').fill('2099-01-01')
  await expect(page.getByText('没有符合筛选条件的运行记录')).toBeVisible()
  await page.getByLabel('开始日期').fill('')
  const row = page.locator('tbody tr').filter({ hasText: '设计对齐任务 11' })
  await expect(row).toContainText('已完成')
  await expect(row.getByRole('link', { name: '查看', exact: true }).locator('svg')).toBeVisible()
  await row.getByRole('button', { name: /^运行操作/ }).click()
  await expect(page.getByRole('menuitem', { name: '查看详情' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: '复制工作流' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: '删除' })).toBeVisible()
  await page.getByRole('menuitem', { name: '重新运行' }).click()
  await page.getByRole('button', { name: '确认重新运行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
})

test('首页显示自动分类，可手选网页分析且无 URL 时仅能预览与保存', async ({ page, request }) => {
  await page.goto('/')
  const select = page.getByLabel('任务类别')
  await page.getByLabel('任务描述').fill('知识检索与泛研究：近期 DAG 调度进展')
  await expect(select).toContainText('深度研究')
  await choose(select, 'knowledge')
  await expect(select).toContainText('网页分析')
  const before = (await (await request.get('/api/runs/summary?pageSize=1')).json()).total
  await page.getByRole('button', { name: '生成工作流并运行' }).click()
  await expect(page.getByLabel('生成工作流预览')).toBeVisible()
  await expect(page.getByRole('dialog').getByLabel('任务类别')).toContainText('网页分析')
  await expect(page.getByRole('button', { name: '确认并执行' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '保存并编辑' })).toBeEnabled()
  await expect(page.getByText(/网页分析需提供一个公开/)).toBeVisible()
  expect((await (await request.get('/api/runs/summary?pageSize=1')).json()).total).toBe(before)
  await expect(page.getByLabel('生成工作流预览').locator('.react-flow__node')).toHaveCount(5)
  await page.getByRole('button', { name: '确认并执行' }).scrollIntoViewIfNeeded()
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({ path: process.env.STUDIO_SCREENSHOTS + '/p1-b-category-preview.png' })
})

test('服务端分页跨页选择完整返工谱系、原子删除，首页只请求五条摘要', async ({ page, request }) => {
  const doc = emptyDocument('p1_crosspage', '跨页返工测试')
  doc.definition.nodes.splice(1, 0, {
    ...defaultNode('task', 'work'),
    config: { value: '完成', delayMs: 0 },
  })
  doc.meta.work = { title: '实际任务', type: 'task' }
  doc.layout.nodes.work = { x: 200, y: 100 }
  doc.definition.edges = [
    { from: 'start', to: 'work' },
    { from: 'work', to: 'end' },
  ]
  const start = async (input: string) => {
    const res = await request.post('/api/runs/draft', { data: { document: doc, input } })
    expect(res.status()).toBe(201)
    const run = (await res.json()) as WorkflowRun
    await expect
      .poll(async () => (await (await request.get('/api/runs/' + run.id)).json()).status)
      .toBe('succeeded')
    return run.id
  }
  const parent = await start('跨页父运行')
  for (let i = 0; i < 11; i++) await start('跨页填充 ' + i)
  const childRes = await request.post('/api/runs/' + parent + '/rework', {
    data: { target: 'work', feedback: '按原配置重执行' },
  })
  expect(childRes.status()).toBe(201)
  const child = ((await childRes.json()) as WorkflowRun).id
  await expect
    .poll(async () => (await (await request.get('/api/runs/' + child)).json()).status)
    .toBe('succeeded')
  const requested: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/runs'))
      requested.push(new URL(req.url()).pathname + new URL(req.url()).search)
  })
  await page.goto('/')
  await expect
    .poll(() =>
      requested.some((url) => url.startsWith('/api/runs/summary?') && url.includes('pageSize=5')),
    )
    .toBe(true)
  expect(requested).not.toContain('/api/runs')
  await page.goto('/runs')
  await choose(page.getByLabel('工作流筛选'), '跨页返工测试')
  await expect(page.getByText('共 13 条')).toBeVisible()
  await page.getByLabel('选择 ' + child.slice(0, 8)).check()
  await page.getByRole('button', { name: '下一页' }).click()
  await page.getByLabel('选择 ' + parent.slice(0, 8)).check()
  await expect(page.getByText('已选择 2 项')).toBeVisible()
  await page.getByRole('button', { name: '批量删除 (2)' }).click()
  await expect(page.getByRole('alertdialog').getByText('删除 2 条运行记录？')).toBeVisible()
  await expect(page.getByRole('button', { name: '确认删除' })).toBeEnabled()
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + '/p1-d-cross-page-selection.png',
    })
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(page.getByText('共 11 条')).toBeVisible()
  expect((await request.get('/api/runs/' + parent)).status()).toBe(404)
  expect((await request.get('/api/runs/' + child)).status()).toBe(404)
  expect(requested).not.toContain('/api/runs')
  await page.getByRole('button', { name: '上一页' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(10)
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({ path: process.env.STUDIO_SCREENSHOTS + '/p1-d-run-list.png' })
})
