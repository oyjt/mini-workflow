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

test('运行弹窗默认自然语言，高级 JSON 显式启用；附件表单仅在实际工具授权时呈现', async ({
  page,
  request,
}) => {
  // 内置普通模板：没有模式 Tabs 或普通 JSON 输入；取消不创建运行。
  await page.goto('/')
  const homeCard = page.locator('article').filter({ hasText: '软件开发' })
  await homeCard.getByRole('button', { name: '运行', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('tablist')).toHaveCount(0)
  await expect(dialog.getByLabel('工作流输入')).toBeVisible()
  await expect(dialog.getByLabel('结构化输入（JSON）')).not.toBeVisible()
  await expect(dialog.getByRole('button', { name: '添加附件' })).toBeVisible()
  await capture(page, 'task-input-home')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()

  const plain = emptyDocument('task-input-plain', '输入测试 · 普通工作流')
  expect((await request.post('/api/workflows', { data: plain })).status()).toBe(201)
  const withFile = emptyDocument('task-input-file', '输入测试 · 附件工作流')
  withFile.definition.nodes.splice(1, 0, {
    ...defaultNode('agent', 'analysis'),
    config: { prompt: '读取用户授权的文本资料并分析', tools: ['readFile'] },
  })
  withFile.meta.analysis = { type: 'agent', title: '读取附件' }
  withFile.layout.nodes.analysis = { x: 160, y: 160 }
  withFile.definition.edges = [
    { from: 'start', to: 'analysis' },
    { from: 'analysis', to: 'end' },
  ]
  expect((await request.post('/api/workflows', { data: withFile })).status()).toBe(201)
  const remote = documentSchema.parse(await (await request.get('/api/templates/knowledge')).json())
  remote.name = '输入测试 · 远程网页'
  expect((await request.post('/api/workflows', { data: remote })).status()).toBe(201)
  await page.goto('/workflows')
  const card = (name: string) => page.locator('article').filter({ hasText: name })
  await card(plain.name).getByRole('button', { name: '运行', exact: true }).click()
  await expect(dialog.getByRole('tablist')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '添加附件' })).toHaveCount(0)
  const task = dialog.getByLabel('工作流输入')
  const advanced = dialog.getByRole('button', { name: '高级输入（JSON）' })
  const json = dialog.getByLabel('结构化输入（JSON）')
  await task.fill('自然语言任务')
  await capture(page, 'task-input-ordinary')
  await advanced.click()
  await expect(json).toHaveValue('"自然语言任务"')
  await expect(task).toHaveCount(0)
  await json.fill('{"limit":3,"task":"结构化任务"}')
  await advanced.click()
  await expect(task).toHaveValue('自然语言任务')
  await advanced.click()
  await expect(json).toHaveValue('{"limit":3,"task":"结构化任务"}')
  await json.fill('{"invalid":')
  await dialog.getByRole('button', { name: '开始执行' }).click()
  await expect(dialog.getByRole('alert')).toContainText('JSON 格式无效')
  await json.fill('{"limit":3,"task":"结构化任务"}')
  await capture(page, 'task-input-advanced')
  await dialog.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  const read = async () =>
    (await (await request.get('/api/runs/' + page.url().split('/').at(-1))).json()) as WorkflowRun
  expect((await read()).input).toEqual({ limit: 3, task: '结构化任务' })

  // 保存的纯远程网页工作流只有网址方式；高级输入也不能绕过现有手动原文限制。
  await page.goto('/workflows')
  await card(remote.name).getByRole('button', { name: '运行', exact: true }).click()
  await expect(dialog.getByRole('tablist')).toHaveCount(0)
  await expect(dialog.getByLabel('工作流输入')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '添加附件' })).toHaveCount(0)
  await dialog.getByLabel('工作流输入').fill('file:///private/article.txt')
  await dialog.getByRole('button', { name: '开始执行' }).click()
  await expect(dialog.getByRole('alert')).toContainText('公开 HTTP(S)')
  await advanced.click()
  await json.fill('{"source":"manual","text":"这不是已授权的远程来源"}')
  await dialog.getByRole('button', { name: '开始执行' }).click()
  await expect(dialog.getByRole('alert')).toContainText('此工作流需要 Tavily 公开来源')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()

  await page.setViewportSize({ width: 390, height: 844 })
  await card(withFile.name).getByRole('button', { name: '运行', exact: true }).click()
  await dialog.getByLabel('工作流输入').fill('分析附件资料')
  const add = dialog.getByRole('button', { name: '添加附件' })
  await add.click()
  await dialog.getByLabel('附件名称 1').fill('../private.txt')
  await dialog.getByLabel('附件正文 1').fill('资料正文')
  await dialog.getByRole('button', { name: '开始执行' }).click()
  await expect(dialog.getByRole('alert')).toContainText('名称不能含本机路径')
  await dialog.getByLabel('附件名称 1').fill('notes.md')
  await add.click()
  await dialog.getByLabel('附件名称 2').fill('notes.md')
  await dialog.getByLabel('附件正文 2').fill('第二份资料')
  await dialog.getByRole('button', { name: '开始执行' }).click()
  await expect(dialog.getByRole('alert')).toContainText('名称唯一')
  await add.click()
  await add.click()
  await expect(add).toBeDisabled()
  await dialog.getByRole('button', { name: '移除附件 4' }).click()
  await dialog.getByLabel('附件名称 2').fill('second.txt')
  await dialog.getByLabel('附件名称 3').fill('third.txt')
  for (const index of [1, 2, 3])
    await dialog.getByLabel('附件正文 ' + index).fill('A'.repeat(25_000))
  await dialog.getByRole('button', { name: '开始执行' }).click()
  await expect(dialog.getByRole('alert')).toContainText('64,000')
  await dialog.getByRole('button', { name: '移除附件 3' }).click()
  await dialog.getByRole('button', { name: '移除附件 2' }).click()
  await dialog.getByLabel('附件正文 1').fill('A'.repeat(32_001))
  await dialog.getByRole('button', { name: '开始执行' }).click()
  await expect(dialog.getByRole('alert')).toContainText('32,000')
  await dialog.getByLabel('附件正文 1').fill('可见的真实文本\n第二行')
  await expect(add).toBeEnabled()
  await expect(dialog.locator('input[type=file]')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await capture(page, 'task-input-attachment-mobile')
  await dialog.getByRole('button', { name: '开始执行' }).click()
  await page.waitForURL(/\/runs\//)
  const result = await read()
  expect(result.input).toEqual({
    task: '分析附件资料',
    attachments: [{ name: 'notes.md', text: '可见的真实文本\n第二行' }],
  })
  expect(result.definition.nodes.find((item) => item.id === 'analysis')?.config).toMatchObject({
    tools: ['readFile'],
  })
})
