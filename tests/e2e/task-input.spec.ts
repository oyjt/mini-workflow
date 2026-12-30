import { test, expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { defaultNode, emptyDocument, documentSchema } from '../../studio/document.ts'
import type { WorkflowRun } from '../../src/types.ts'

async function capture(page: Page, name: string) {
  if (!process.env.STUDIO_SCREENSHOTS) return
  mkdirSync(process.env.STUDIO_SCREENSHOTS, { recursive: true })
  await page.screenshot({
    path: process.env.STUDIO_SCREENSHOTS + '/' + name + '.png',
    animations: 'disabled',
  })
}

test('普通弹窗仅自然语言；网页只显示可用方式；旧权限明确拒绝并可移除', async ({
  page,
  request,
}) => {
  await page.goto('/')
  const dialog = page.getByRole('dialog')
  const start = dialog.getByRole('button', { name: '开始执行' })
  const cancel = dialog.getByRole('button', { name: '取消', exact: true })
  const task = dialog.getByLabel('工作流输入')
  const noExtras = async () => {
    await expect(dialog.getByRole('button', { name: /高级输入|添加附件/ })).toHaveCount(0)
    await expect(dialog.getByLabel('结构化输入（JSON）')).toHaveCount(0)
    await expect(dialog.locator('textarea')).toHaveCount(1)
    await expect(task).toBeVisible()
    await expect(dialog.getByText('任务描述', { exact: true })).toHaveCount(0)
    await expect(dialog.getByText('文章网址', { exact: true })).toHaveCount(0)
  }
  await page
    .locator('article')
    .filter({ hasText: '软件开发' })
    .getByRole('button', { name: '运行', exact: true })
    .click()
  await expect(dialog.getByRole('tablist')).toHaveCount(0)
  await noExtras()
  await capture(page, 'task-input-home')
  await cancel.click()
  const plain = emptyDocument('task-input-plain', '输入测试 · 普通工作流')
  expect((await request.post('/api/workflows', { data: plain })).status()).toBe(201)
  const legacy = emptyDocument('task-input-file', '输入测试 · 旧附件工作流')
  legacy.definition.nodes.splice(1, 0, {
    ...defaultNode('agent', 'analysis'),
    config: { prompt: '旧附件读取', tools: ['readFile'] },
  })
  legacy.meta.analysis = { type: 'agent', title: '旧附件' }
  legacy.layout.nodes.analysis = { x: 160, y: 160 }
  legacy.definition.edges = [
    { from: 'start', to: 'analysis' },
    { from: 'analysis', to: 'end' },
  ]
  expect((await request.post('/api/workflows', { data: legacy })).status()).toBe(201)
  const remote = documentSchema.parse(await (await request.get('/api/templates/knowledge')).json())
  remote.name = '输入测试 · 远程网页'
  expect((await request.post('/api/workflows', { data: remote })).status()).toBe(201)
  await page.goto('/workflows')
  const card = (name: string) => page.locator('article').filter({ hasText: name })
  const runCard = async (name: string) =>
    card(name).getByRole('button', { name: '运行', exact: true }).click()
  await runCard(plain.name)
  await noExtras()
  await task.fill('自然语言任务')
  await capture(page, 'task-input-ordinary')
  await start.click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  const read = async () =>
    (await (await request.get('/api/runs/' + page.url().split('/').at(-1))).json()) as WorkflowRun
  expect((await read()).input).toBe('自然语言任务')
  await page.goto('/workflows')
  await runCard(remote.name)
  await expect(dialog.getByRole('tablist')).toHaveCount(0)
  await noExtras()
  await task.fill('file:///private/article.txt')
  await start.click()
  await expect(dialog.getByRole('alert')).toContainText('公开 HTTP(S)')
  await cancel.click()
  await runCard(legacy.name)
  await noExtras()
  await task.fill('任务')
  await start.click()
  await expect(dialog.getByRole('alert')).toContainText('文本附件工具已停用')
  await cancel.click()
  const saved = await (await request.get('/api/workflows/' + legacy.definition.id)).json()
  expect(
    saved.definition.nodes.find((item: { id: string }) => item.id === 'analysis').config.tools,
  ).toEqual(['readFile'])
  const rejected = await request.post('/api/runs/draft', {
    data: {
      document: plain,
      input: { task: '任务', attachments: [{ name: 'a.txt', text: 'private' }] },
    },
  })
  expect(rejected.status()).toBe(400)
  expect(await rejected.text()).toContain('文本附件输入已停用')
  await card(legacy.name).getByRole('link', { name: '编辑', exact: true }).click()
  await page.locator('.react-flow__node[data-id="analysis"]').click()
  await page.getByRole('tab', { name: '高级', exact: true }).click()
  const oldPermission = page.getByLabel('旧文本附件（已停用）')
  await expect(oldPermission).toBeChecked()
  await oldPermission.click()
  await expect(oldPermission).toHaveCount(0)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect
    .poll(async () => {
      const doc = await (await request.get('/api/workflows/' + legacy.definition.id)).json()
      return doc.definition.nodes.find((item: { id: string }) => item.id === 'analysis').config
        .tools
    })
    .toEqual([])
  await page.goto('/workflows')
  await page.setViewportSize({ width: 390, height: 844 })
  await runCard(plain.name)
  await noExtras()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await capture(page, 'task-input-mobile')
  await start.click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  expect((await read()).input).toBeNull()
})
