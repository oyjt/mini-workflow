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
  await shot(page, 'tools-quality-generated')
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
  expect(run.nodes.facts.output.evidence).toMatchObject([
    { url: 'https://example.com/evidence', status: 'verified' },
  ])
  const facts = page.getByRole('button', { name: /事实与材料研究/ }).first()
  await facts.click()
  await expect(page.getByLabel('实际工具与证据')).toContainText('实际返回来源')
  await expect(page.getByLabel('实际工具与证据')).toContainText('原文已读取')
  const actual = page.getByLabel('实际工具与证据')
  await actual.scrollIntoViewIfNeeded()
  await actual.locator('summary').first().click()
  await expect(actual).toContainText('https://example.com/evidence')
  await shot(page, 'tools-quality-evidence')
  // 现有编辑器打开一个实际生成并保存的工作流，核对四项权限。
  const doc = documentSchema.parse(
    await (await request.post('/api/workflows', { data: run.metadata })).json(),
  )
  await page.goto('/workflows/' + doc.definition.id)
  await page.locator('.react-flow__node[data-id="facts"]').click()
  await page.getByRole('button', { name: '高级', exact: true }).click()
  await expect(page.getByLabel('模型原生搜索')).toBeChecked()
  await expect(page.getByLabel('读取指定公开网页')).toBeChecked()
  await expect(page.getByLabel('读取本次输入附件')).not.toBeChecked()
  await expect(page.getByLabel('确定性计算器')).not.toBeChecked()
  await shot(page, 'tools-quality-permissions')
})
