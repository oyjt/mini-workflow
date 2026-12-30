import { choose } from './select.ts'
import { expect, test } from '@playwright/test'
import { documentSchema } from '../../studio/document.ts'
import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'

async function capture(page: Page, name: string) {
  const folder = process.env.STUDIO_SCREENSHOTS
  if (!folder) return
  mkdirSync(folder, { recursive: true })
  await page.screenshot({ path: folder + '/' + name + '.png' })
}

test('属性表单配置变量与结构化字段、JSON 双向同步、撤销和 Verify 切换', async ({
  page,
  request,
}) => {
  const template = documentSchema.parse(
    await (await request.get('/api/templates/knowledge')).json(),
  )
  expect(template.layout.direction).toBe('TB')
  const doc = documentSchema.parse(
    await (await request.post('/api/workflows', { data: template })).json(),
  )
  await page.goto('/workflows/' + doc.definition.id)
  await page.locator('.react-flow__node[data-id="summary"]').click()
  await page.getByRole('tab', { name: '输入输出', exact: true }).click()
  await page.getByRole('button', { name: '添加输入变量' }).click()
  const name = page.getByLabel('变量名 4')
  await name.fill('task')
  await name.blur()
  await expect(page.getByText('名称不可重复', { exact: false }).first()).toBeVisible()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('请修正无效配置')
  expect((await (await request.get('/api/workflows/' + doc.definition.id)).json()).version).toBe(
    doc.version,
  )
  await expect(name).toHaveValue('task')
  await name.fill('body')
  await name.blur()
  await choose(page.getByLabel('变量来源 4'), 'read')
  await page.getByLabel('变量路径 4').fill('text')
  await page.getByLabel('变量路径 4').blur()
  await page.getByText('高级 JSON 配置', { exact: true }).click()
  await expect(page.getByLabel('字段绑定 (JSON)')).toHaveValue(/"name": "body"/)
  const bindingJson = page.getByLabel('字段绑定 (JSON)')
  const validJson = await bindingJson.inputValue()
  await bindingJson.fill('{')
  await bindingJson.blur()
  await page.getByRole('button', { name: '运行', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('请修正无效配置')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await bindingJson.fill(validJson)
  await bindingJson.blur()
  await page.getByRole('button', { name: '添加输入变量' }).click()
  await page.getByRole('button', { name: '删除变量 5' }).click()
  await expect(page.getByLabel('变量名 5')).toHaveCount(0)
  await page.getByRole('button', { name: '添加输出字段' }).click()
  await page.getByLabel('输出字段名 1').fill('summary')
  await page.getByLabel('输出字段名 1').blur()
  await page.getByLabel('输出字段描述 1').fill('文章总结')
  await page.getByLabel('输出字段描述 1').blur()
  await expect(page.getByLabel('结构化输出字段 (JSON)')).toHaveValue(/文章总结/)
  await page
    .getByLabel('结构化输出字段 (JSON)')
    .fill(JSON.stringify([{ name: 'summary', description: 'JSON 更新' }]))
  await page.getByLabel('结构化输出字段 (JSON)').blur()
  await expect(page.getByLabel('输出字段描述 1')).toHaveValue('JSON 更新')
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await page.locator('.react-flow__node[data-id="summary"]').click()
  await page.getByRole('tab', { name: '输入输出', exact: true }).click()
  await expect(page.getByLabel('输出字段描述 1')).toHaveValue('文章总结')
  await capture(page, 'p1-c-agent-form')
  await page.locator('.react-flow__node[data-id="verify"]').click()
  await page.getByRole('tab', { name: '基础配置', exact: true }).click()
  await choose(page.getByLabel('验收方式'), 'assert')
  await page.getByLabel('断言字段路径 1').fill('structured.summary')
  await page.getByLabel('断言字段路径 1').blur()
  await page.getByText('高级 JSON 配置', { exact: true }).click()
  await expect(page.getByLabel('断言列表 (JSON)')).toHaveValue(/structured/)
  await choose(page.getByLabel('验收方式'), 'judge')
  await page.getByRole('button', { name: '添加验收标准' }).click()
  await page.getByLabel('验收标准 2', { exact: true }).fill('摘要与正文一致')
  await page.getByLabel('验收标准 2', { exact: true }).blur()
  if (!(await page.getByLabel('验收标准 (JSON 字符串数组)').isVisible()))
    await page.getByText('高级 JSON 配置', { exact: true }).click()
  await expect(page.getByLabel('验收标准 (JSON 字符串数组)')).toHaveValue(/摘要与正文一致/)
  await capture(page, 'p1-c-judge-form')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('保存成功')
  await page.reload()
  await page.locator('.react-flow__node[data-id="verify"]').click()
  await expect(page.getByLabel('验收标准 2', { exact: true })).toHaveValue('摘要与正文一致')
})
