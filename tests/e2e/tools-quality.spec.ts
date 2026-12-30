import { choose } from './select.ts'
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { documentSchema } from '../../studio/document.ts'
async function shot(page: Page, name: string) {
  const dir = process.env.STUDIO_SCREENSHOTS
  if (dir) {
    mkdirSync(dir, { recursive: true })
    await page.screenshot({ path: dir + '/' + name + '.png' })
  }
}
test('公众号事实工作流生成、工具权限、实际来源、有限返工与最终验收', async ({ page, request }) => {
  await page.goto('/')
  await page
    .getByLabel('任务描述')
    .fill('TQ_FACTUAL 请生成一篇有关小米汽车近期公开事实的公众号文章')
  await page.getByRole('button', { name: '生成工作流并运行' }).click()
  await expect(page.getByLabel('生成工作流预览')).toBeVisible()
  await expect(page.getByLabel('生成工作流预览').getByText('事实与材料研究')).toBeVisible()
  const preview = page.getByLabel('生成工作流预览')
  await expect(preview.getByText('已折叠 6 条依赖')).toBeVisible()
  await expect(preview.locator('.react-flow__edge')).toHaveCount(7)
  await preview.locator('.react-flow__node[data-id="facts"]').click()
  await expect(preview.locator('.react-flow__edge')).toHaveCount(7)
  await shot(page, 'tools-quality-generated')
  await preview.getByRole('button', { name: '显示全部连线' }).click()
  await expect(preview.locator('.react-flow__edge')).toHaveCount(13)
  await shot(page, 'dag-expanded-preview')
  await preview.getByRole('button', { name: '仅主流程' }).click()
  await expect(preview.locator('.react-flow__edge')).toHaveCount(7)

  await page.getByRole('button', { name: '确认并执行' }).click()
  await page.waitForURL(/\/runs\//)
  await expect(page.getByTestId('run-status')).toHaveText('失败')
  const id = page.url().split('/').at(-1)!
  await expect
    .poll(async () => (await (await request.get('/api/runs/' + id + '/lineage')).json()).length)
    .toBe(2)
  await page.getByRole('button', { name: '查看返工记录' }).click()
  const child = page.getByRole('link', { name: /返工第 1 轮/ })
  await expect(child).toBeVisible()
  await child.click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await expect(page.getByTestId('verification-status')).toHaveText('验收通过')
  await shot(page, 'tools-quality-reviewed')
  const run = await (await request.get('/api/runs/' + page.url().split('/').at(-1))).json()
  expect(run.nodes.facts.attempts).toBe(0)
  expect(run.definition.edges).toHaveLength(13)
  await page.getByRole('tab', { name: 'DAG 流程' }).click()
  await expect(page.getByText('已折叠 6 条依赖')).toBeVisible()
  await expect(page.locator('.react-flow__edge')).toHaveCount(7)
  await page.locator('.react-flow__node[data-id="facts"]').click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(7)
  await shot(page, 'dag-run-selected-main')
  await page.getByRole('button', { name: '显示全部连线' }).click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(13)
  await shot(page, 'dag-run-all')
  await page.getByRole('button', { name: '仅主流程' }).click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(7)
  await shot(page, 'dag-run-main')
  await page.getByRole('button', { name: '整理视图' }).click()
  await expect(page.getByRole('button', { name: '原始布局' })).toBeVisible()
  const unchanged = await (await request.get('/api/runs/' + run.id)).json()
  expect(unchanged.metadata.layout).toEqual(run.metadata.layout)
  expect(unchanged.definition.edges).toEqual(run.definition.edges)
  await page.getByRole('tab', { name: '时间线' }).click()

  expect(run.nodes.facts.output.evidence).toMatchObject([
    { url: 'https://example.com/evidence', status: 'extracted' },
  ])
  const facts = page.getByRole('button', { name: /事实与材料研究/ }).first()
  await facts.click()
  await expect(page.getByLabel('实际工具与证据')).toContainText('Tavily')
  await expect(page.getByLabel('实际工具与证据')).toContainText('远程摘录（非独立核验全文）')
  const actual = page.getByLabel('实际工具与证据')
  await actual.scrollIntoViewIfNeeded()
  await actual
    .getByRole('button', { name: /实际远程摘录/ })
    .first()
    .click()
  await expect(actual).toContainText('https://example.com/evidence')
  await shot(page, 'tools-quality-evidence')
  // 现有编辑器打开一个实际生成并保存的工作流，核对四项权限。
  const doc = documentSchema.parse(
    await (await request.post('/api/workflows', { data: run.metadata })).json(),
  )
  await page.goto('/workflows/' + doc.definition.id)
  await expect(page.locator('.react-flow__edge')).toHaveCount(7)
  await choose(page.getByLabel('自动布局'), 'LR')
  await choose(page.getByLabel('自动布局'), 'TB')
  await page.getByRole('button', { name: '适应画布' }).click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(7)
  await shot(page, 'dag-editor-main')
  await page.locator('.react-flow__node[data-id="facts"]').click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(7)
  await page.getByRole('button', { name: '显示全部连线' }).click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(13)
  await shot(page, 'dag-editor-expanded')
  const dependency = page.locator('.react-flow__edge[data-id="facts:draft"] .react-flow__edge-path')
  const point = await dependency.evaluate((element) => {
    const path = element as SVGPathElement
    const p = path.getPointAtLength(path.getTotalLength() / 2)
    return new DOMPoint(p.x, p.y).matrixTransform(path.getScreenCTM()!).toJSON() as {
      x: number
      y: number
    }
  })
  await page.mouse.click(point.x, point.y)
  await expect(page.getByRole('button', { name: '删除连线' })).toBeVisible()
  await page.getByRole('button', { name: '删除连线' }).click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(12)
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(13)

  await page.getByRole('button', { name: '仅主流程' }).click()
  await page.locator('.react-flow__node[data-id="facts"]').click()
  await page.getByRole('tab', { name: '高级', exact: true }).click()
  await expect(page.getByLabel('Tavily 搜索')).toBeChecked()
  await expect(page.getByLabel('Tavily 网页提取')).toBeChecked()
  await expect(page.getByLabel('读取本次输入附件')).not.toBeChecked()
  await expect(page.getByLabel('确定性计算器')).not.toBeChecked()
  await shot(page, 'tools-quality-permissions')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect
    .poll(
      async () =>
        (await (await request.get('/api/workflows/' + doc.definition.id)).json()).definition.edges,
    )
    .toEqual(doc.definition.edges)
  // 缩小屏幕与深色保留主流程和查看入口。
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.locator('.react-flow__node')).toHaveCount(8)
  await page.getByRole('button', { name: '适应画布' }).click()
  await page.getByTitle('切换主题').click()
  await page.getByTitle('切换主题').click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.getByRole('button', { name: '显示全部连线' })).toBeVisible()
  await shot(page, 'dag-mobile-dark')
})
