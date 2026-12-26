import { expect, test } from '@playwright/test'
import { emptyDocument } from '../../studio/document.ts'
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
  const before = (await (await request.get('/api/runs')).json()) as WorkflowRun[]
  await page.getByLabel('任务描述').fill('帮我总结新闻 https://example.com/article')
  await page.getByRole('button', { name: '生成工作流并运行' }).click()
  await expect(page.getByLabel('生成工作流预览')).toBeVisible()
  expect(((await (await request.get('/api/runs')).json()) as WorkflowRun[]).length).toBe(
    before.length,
  )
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
  await page.getByLabel('工作流筛选').selectOption('设计对齐专用流程')
  await expect(page.locator('tbody tr')).toHaveCount(10)
  await page.getByRole('button', { name: '下一页' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(2)
  await page.getByLabel('每页条数').selectOption('20')
  await expect(page.locator('tbody tr')).toHaveCount(12)
  await page.getByLabel('开始日期').fill('2099-01-01')
  await expect(page.getByText('没有符合筛选条件的运行记录')).toBeVisible()
  await page.getByLabel('开始日期').fill('')
  const row = page.locator('tbody tr').filter({ hasText: '设计对齐任务 11' })
  await expect(row).toContainText('已完成')
  await row.getByRole('button', { name: /^运行操作/ }).click()
  await expect(page.getByRole('menuitem', { name: '查看详情' })).toBeVisible()
  await page.getByRole('menuitem', { name: '重新运行' }).click()
  await page.getByRole('button', { name: '确认重新运行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
})
