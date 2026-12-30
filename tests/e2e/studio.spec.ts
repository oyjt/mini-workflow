import { choose } from './select.ts'
import { test, expect, type Page, type Locator } from '@playwright/test'
import { emptyDocument, defaultNode } from '../../studio/document.ts'
import type { WorkflowRun } from '../../src/types.ts'
import { mkdirSync } from 'node:fs'

const node = (page: Page, id: string) => page.locator('.react-flow__node[data-id="' + id + '"]')
async function connect(page: Page, source: Locator, target: Locator) {
  const a = await source.boundingBox(),
    b = await target.boundingBox()
  if (!a || !b) throw Error('找不到端口')
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 })
  await page.mouse.up()
}
async function execute(page: Page, input: unknown = null) {
  await page.getByRole('button', { name: '运行', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('tablist', { name: '输入方式' })).toHaveCount(0)
  if (input !== null && typeof input !== 'string') {
    await page.getByRole('button', { name: '高级输入（JSON）' }).click()
    await page.getByLabel('结构化输入（JSON）').fill(JSON.stringify(input))
  } else if (typeof input === 'string') {
    await page.getByLabel('工作流输入').fill(input)
  }
  await page.getByRole('button', { name: '开始执行' }).click()
  await page.waitForURL(/\/runs\//)
  const result = await (await page.request.get('/api/runs/' + page.url().split('/').at(-1))).json()
  expect(result.input).toEqual(input)
}
const screen = process.env.STUDIO_SCREENSHOTS
async function screenshot(page: Page, name: string) {
  if (screen) {
    mkdirSync(screen, { recursive: true })
    await page.screenshot({ path: screen + '/' + name + '.png' })
  }
}
test('真实画布拖拽、连线、删除、重连、历史、保存刷新及导出导入', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/workflows')
  await page.getByRole('link', { name: '创建工作流' }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
  await page.getByRole('textbox', { name: '工作流名称' }).fill('E2E 编排')
  const canvas = page.locator('.react-flow')
  await page
    .getByRole('button', { name: /普通任务/ })
    .dragTo(canvas, { targetPosition: { x: 120, y: 260 } })
  await expect(page.locator('.react-flow__node')).toHaveCount(3)
  const task = page.locator('.react-flow__node').filter({ hasText: '普通任务' }).first()
  const taskId = await task.getAttribute('data-id')
  expect(taskId).toBeTruthy()
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
  await page.getByRole('button', { name: '重做', exact: true }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(3)
  // 删除默认 start→end，再使用真实 Handle 鼠标连线。
  await page.locator('.react-flow__edge').first().click({ force: true })
  await page.keyboard.press('Delete')
  await expect(page.locator('.react-flow__edge')).toHaveCount(0)
  await connect(
    page,
    node(page, 'start').locator('.react-flow__handle.source'),
    node(page, taskId!).locator('.react-flow__handle.target'),
  )
  await expect(page.locator('.react-flow__edge')).toHaveCount(1)
  await connect(
    page,
    node(page, taskId!).locator('.react-flow__handle.source'),
    node(page, 'end').locator('.react-flow__handle.target'),
  )
  await expect(page.locator('.react-flow__edge')).toHaveCount(2)
  // 拖动真实边的目标 anchor 到另一 Handle，再撤销重连。
  const sourceEdge = page.locator('.react-flow__edge[data-id="start:' + taskId + '"]')
  await connect(
    page,
    sourceEdge.locator('.react-flow__edgeupdater-target'),
    node(page, 'end').locator('.react-flow__handle.target'),
  )
  await expect(page.locator('.react-flow__edge[data-id="start:end"]')).toHaveCount(1)
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(sourceEdge).toHaveCount(1)
  // 重复连接被拒绝。
  await connect(
    page,
    node(page, 'start').locator('.react-flow__handle.source'),
    node(page, taskId!).locator('.react-flow__handle.target'),
  )
  await expect(page.locator('.react-flow__edge')).toHaveCount(2)
  await choose(page.getByLabel('自动布局'), 'LR')
  await sourceEdge.click({ force: true })
  await page.getByRole('button', { name: '在线路中插入节点' }).click()
  await page.getByRole('menuitem', { name: 'AI Agent', exact: true }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(4)
  await expect(page.locator('.react-flow__edge')).toHaveCount(3)
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(3)
  await page.getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '校验', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('校验通过')
  await node(page, taskId!).click()
  await page.getByRole('textbox', { name: '节点名称' }).fill('编辑任务')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.waitForURL(/\/workflows\/w/)
  await page.reload()
  await expect(page.getByText('编辑任务', { exact: true })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '导出', exact: true }).click()
  const file = await download
  const path = await file.path()
  await page.getByRole('link', { name: '我的工作流', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles(path!)
  await page.waitForURL(/\/workflows\/w/)
  await expect(page.getByText('编辑任务', { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})
test('Agent 研发模板、实际审批、刷新及 SSE 自动重连、历史冻结', async ({
  page,
  context,
  request,
}) => {
  const doc = emptyDocument('approvalFixture', '实际审批测试')
  doc.definition.nodes.splice(
    1,
    0,
    defaultNode('approval', 'approval'),
    defaultNode('task', 'delivery'),
  )
  doc.meta.approval = { type: 'approval', title: '交付审批' }
  doc.meta.delivery = { type: 'task', title: '交付' }
  doc.layout.nodes.approval = { x: 260, y: 100 }
  doc.layout.nodes.delivery = { x: 440, y: 100 }
  doc.definition.edges = [
    { from: 'start', to: 'approval' },
    { from: 'approval', to: 'delivery' },
    { from: 'delivery', to: 'end' },
  ]
  expect((await request.post('/api/workflows', { data: doc })).status()).toBe(201)
  await page.goto('/workflows/approvalFixture')
  await choose(page.getByLabel('自动布局'), 'TB')
  // 自动布局完成后整图位于画布内，防止旧测量/动画导致保存截断视口。
  await expect
    .poll(async () =>
      page.locator('.react-flow').evaluate((root) => {
        const frame = root.getBoundingClientRect()
        return [...root.querySelectorAll('.react-flow__node')].every((n) => {
          const r = n.getBoundingClientRect()
          return (
            r.top >= frame.top - 2 &&
            r.bottom <= frame.bottom + 2 &&
            r.left >= frame.left - 2 &&
            r.right <= frame.right + 2
          )
        })
      }),
    )
    .toBe(true)

  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('保存成功')
  const workflowUrl = page.url()
  await page.waitForTimeout(350) // 等待真实视口动画结束再截图。
  await screenshot(page, '01-editor')
  await execute(page, { requirement: '实现可视化 DAG 工作流' })
  await expect(page.getByTestId('run-status')).toHaveText('待审批', { timeout: 15000 })
  await page.reload()
  await expect(page.getByTestId('run-status')).toHaveText('待审批')
  await page.locator('[data-node-id=approval]').click()
  await expect(page.getByText('等待人工审批', { exact: true })).toBeVisible()
  await page.waitForTimeout(350)
  await screenshot(page, '02-approval')
  const id = page.url().split('/').at(-1)!
  await context.setOffline(true)
  const approval = await request.post('/api/runs/' + id + '/nodes/approval/approve', {
    data: { approved: true },
  })
  expect(approval.status()).toBe(200)
  await context.setOffline(false)
  await expect(page.getByTestId('run-status')).toHaveText('成功', { timeout: 15000 })
  const run = (await (await request.get('/api/runs/' + id)).json()) as WorkflowRun
  expect(run.nodes.delivery?.status).toBe('succeeded')
  await page.locator('[data-node-id=delivery]').click()
  await expect(page.getByText('输出 / 产物')).toBeVisible()
  await screenshot(page, '03-run-complete')
  await page.goto(workflowUrl)
  await page.getByRole('textbox', { name: '工作流名称' }).fill('新模板名称')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.goto('/runs/' + id)
  await expect(page.getByText('实际审批测试', { exact: true })).toBeVisible()
})
test('真实暂停、恢复、取消及深色主题', async ({ page, request }) => {
  const doc = emptyDocument('controlsTest', '控制测试')
  doc.definition.nodes.splice(1, 0, {
    ...defaultNode('task', 'slow'),
    // 留出真实浏览器导航与按钮稳定时间，避免矩阵中慢机器上的暂停竞态。
    config: { delayMs: 5000, value: 'done' },
  })
  doc.meta.slow = { type: 'task', title: '慢任务' }
  doc.layout.nodes.slow = { x: 260, y: 100 }
  doc.definition.edges = [
    { from: 'start', to: 'slow' },
    { from: 'slow', to: 'end' },
  ]
  const created = await request.post('/api/workflows', { data: doc })
  expect(created.status()).toBe(201)
  await page.goto('/workflows/controlsTest')
  await execute(page)
  await expect(page.getByTestId('run-status')).toHaveText('运行中')
  await screenshot(page, 'p1-e-active')
  await page.getByRole('button', { name: '暂停', exact: true }).click()
  await expect(page.getByTestId('run-status')).toHaveText('已暂停', { timeout: 10000 })
  await page.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功', { timeout: 10000 })
  await page.goto('/workflows/controlsTest')
  await execute(page)
  await expect(page.getByTestId('run-status')).toHaveText('运行中')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByTestId('run-status')).toHaveText('已取消', { timeout: 10000 })
  await screenshot(page, 'p1-e-cancelled')
  await page.getByTitle('切换主题').click()
  await page.getByTitle('切换主题').click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await screenshot(page, '04-dark')
})

test('AI 生成、保存、编辑并使用指定工作流总结文章任务', async ({ page }) => {
  await page.goto('/workflows')
  await page.getByRole('button', { name: 'AI 生成', exact: true }).click()
  await page.getByLabel('工作流描述').fill('生成一个读取公开文章并总结的知识收集工作流')
  await page.getByRole('button', { name: '生成预览' }).click()
  await expect(page.getByLabel('生成工作流预览')).toBeVisible()
  await page.getByRole('button', { name: '保存并编辑' }).click()
  await expect(page).toHaveURL(/\/workflows\/w[0-9a-f]+/)
  await expect(page.locator('.react-flow__node')).toHaveCount(5)
  await node(page, 'summary').click()
  await expect(page.getByLabel('Agent 角色')).toContainText('研究')
  await choose(page.getByLabel('节点模型'), 'fixture-reviewer')
  await page.getByLabel('系统提示词').fill('使用中文结构化总结')
  await page.getByLabel('工作流名称').fill('我保存的知识收集流程')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('保存成功')
  await page.reload()
  await expect(page.getByLabel('工作流名称')).toHaveValue('我保存的知识收集流程')
  await page.goto('/workflows')
  const card = page.locator('article').filter({ hasText: '我保存的知识收集流程' })
  await card.getByRole('button', { name: '运行', exact: true }).click()
  await page.getByLabel('工作流输入').fill('https://example.com/article')
  await page.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功', { timeout: 15000 })
  await expect(
    page.getByText('测试文章：基于提供资料。来源 https://example.com/article', { exact: true }),
  ).toBeVisible()
  await page.locator('[data-node-id=verify]').click()
  await expect(page.getByLabel('验收结果')).toContainText('通过')
  await page.getByRole('button', { name: '任务结果', exact: true }).click()
  await expect(page.getByText('实际 Token Usage 汇总')).toBeVisible()
  await page.reload()
  await expect(
    page.getByText('测试文章：基于提供资料。来源 https://example.com/article', { exact: true }),
  ).toBeVisible()
})

test('验收失败与模型错误在真实 Studio 中区分并阻断下游', async ({ page }) => {
  await page.goto('/workflows')
  await page.getByRole('button', { name: 'AI 生成', exact: true }).click()
  await choose(page.getByLabel('任务类别'), 'knowledge')
  await page.getByLabel('工作流描述').fill('为网页正文生成知识总结和验收流程')
  await page.getByRole('button', { name: '生成预览' }).click()
  await expect(page.getByLabel('生成工作流预览')).toBeVisible()
  await page.getByRole('button', { name: '保存并编辑' }).click()
  await expect(page).toHaveURL(/\/workflows\/w[0-9a-f]+/)
  const url = page.url()
  await node(page, 'verify').click()
  await choose(page.getByLabel('验收方式'), 'assert')
  await page.getByText('高级 JSON 配置', { exact: true }).click()
  const list = page.getByLabel('断言列表 (JSON)')
  await list.fill(JSON.stringify([{ label: '必须有缺失字段', path: ['missing'], op: 'exists' }]))
  await list.blur()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('保存成功')
  await page.getByRole('button', { name: '运行', exact: true }).click()
  await page.getByLabel('工作流输入').fill('https://example.com/article')
  await page.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('失败', { timeout: 15000 })
  await page.locator('[data-node-id=verify]').click()
  await expect(page.getByLabel('验收结果')).toContainText('未通过')
  await expect(page.getByLabel('验收结果')).toContainText('必须有缺失字段')
  await expect(page.getByTestId('verification-status')).toHaveText('验收未通过')
  await screenshot(page, 'v1-assert-failure')
  await page.getByRole('tab', { name: 'DAG 流程' }).click()
  await expect(node(page, 'end')).toContainText('已跳过')
  await page.goto(url)
  await node(page, 'verify').click()
  await choose(page.getByLabel('验收方式'), 'judge')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('保存成功')
  await page.getByRole('button', { name: '运行', exact: true }).click()
  await page.getByLabel('工作流输入').fill('https://example.com/article')
  await page.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('失败', { timeout: 15000 })
  await page.locator('[data-node-id=verify]').click()
  await expect(page.locator('main aside').getByText('模型输出错误', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'DAG 流程' }).click()
  await expect(node(page, 'end')).toContainText('已跳过')
})

test('正式模板预览、独立创建并保存', async ({ page, request }) => {
  await page.goto('/workflows')
  const before = await (await request.get('/api/workflows')).json()
  await page.getByRole('button', { name: '内置模板' }).click()
  await page.getByRole('button', { name: /深度研究/ }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(7)
  expect(await (await request.get('/api/workflows')).json()).toHaveLength(before.length)
  await page.getByRole('button', { name: '创建副本' }).click()
  await page.waitForURL(/\/workflows\/w/)
  await expect(page.getByLabel('工作流名称')).toHaveValue('深度研究')
  await page.getByLabel('工作流名称').fill('我的正式研究流程')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('保存成功')
})

test('人工反馈返工、保留旧失败验收并重新审批', async ({ page, request }) => {
  const doc = emptyDocument('reworkE2E', '反馈返工')
  doc.definition.nodes.splice(
    1,
    0,
    defaultNode('agent', 'writer'),
    {
      ...defaultNode('verify', 'verify'),
      config: {
        mode: 'assert',
        source: 'writer',
        assertions: [{ label: '结果必须完成', path: ['text'], op: 'eq', value: '完成' }],
      },
    },
    defaultNode('approval', 'approval'),
  )
  for (const [i, type] of ['writer', 'verify', 'approval'].entries()) {
    doc.meta[type] = {
      type: type === 'writer' ? 'agent' : (type as 'verify' | 'approval'),
      title: type,
    }
    doc.layout.nodes[type] = { x: 240 + i * 260, y: 100 }
  }
  doc.definition.edges = [
    { from: 'start', to: 'writer' },
    { from: 'writer', to: 'verify' },
    { from: 'verify', to: 'approval' },
    { from: 'approval', to: 'end' },
  ]
  expect((await request.post('/api/workflows', { data: doc })).status()).toBe(201)
  await page.goto('/workflows/reworkE2E')
  await execute(page, '任务')
  await expect(page.getByTestId('run-status')).toHaveText('失败')
  const first = page.url().split('/').at(-1)!
  await page.locator('[data-node-id=writer]').click()
  await page.getByLabel('返工反馈').fill('明确修改为完成')
  await page.getByRole('button', { name: '重新执行该节点及下游' }).click()
  await expect(page).not.toHaveURL(new RegExp(first))
  await expect(page.getByTestId('run-status')).toHaveText('待审批', { timeout: 15000 })
  await expect(page.getByText('返工第 1 轮', { exact: false })).toBeVisible()
  await page.locator('[data-node-id=approval]').click()
  await page.getByRole('button', { name: '批准', exact: true }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  const original = await (await request.get('/api/runs/' + first)).json()
  expect(original.status).toBe('failed')
  expect(original.nodes.verify.failure.code).toBe('acceptance_failed')
  await page.getByRole('link', { name: '查看上一版及验收结果' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('失败')
  await page.reload()
  await expect(page.getByText('完整谱系 2 个版本')).toBeVisible()
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByRole('alertdialog').getByText('删除 2 条运行记录？')).toBeVisible()
  await expect(page.getByRole('button', { name: '确认删除' })).toBeDisabled()
  await page.getByLabel(/一并选择完整返工谱系/).check()
  await expect(page.getByRole('button', { name: '确认删除' })).toBeEnabled()
  await screenshot(page, 'p1-b-lineage-delete')
  await page.getByRole('button', { name: '取消', exact: true }).click()
})

test('任务首页六类模板直接执行、三视图及批量删除', async ({ page, request, context }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '开始一个任务' })).toBeVisible()
  await expect(page.locator('article')).toHaveCount(6)
  await screenshot(page, '05-home')
  const template = page.locator('article').filter({ hasText: '网页分析' })
  const docs = await (await request.get('/api/workflows')).json()
  await template.getByRole('button', { name: '运行', exact: true }).click()
  await page.getByLabel('工作流输入').fill('https://example.com/article')
  await page.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功', { timeout: 15000 })
  const id = page.url().split('/').at(-1)!
  expect(await (await request.get('/api/workflows')).json()).toHaveLength(docs.length)
  await expect(page.getByRole('heading', { name: '执行时间线' })).toBeVisible()
  await expect(
    page.getByText('测试文章：基于提供资料。来源 https://example.com/article', { exact: true }),
  ).toBeVisible()
  await expect(page.getByText('总 Token', { exact: true })).toBeVisible()
  await expect(page.getByTestId('verification-status')).toHaveText('验收通过')
  await screenshot(page, '06-timeline-result')
  await page.getByRole('tab', { name: '原始输出 (JSON)', exact: true }).click()
  await expect(page.locator('main aside pre').filter({ hasText: '测试文章' })).toBeVisible()
  await screenshot(page, 'v1-run-json')
  await page.getByRole('tab', { name: '预览 (Markdown)', exact: true }).click()
  await page.getByRole('tab', { name: 'DAG 流程' }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(5)
  await screenshot(page, '07-dag')
  await page.getByRole('tab', { name: '运行结果' }).click()
  await expect(
    page.getByText('测试文章：基于提供资料。来源 https://example.com/article', { exact: true }),
  ).toBeVisible()
  const observer = await context.newPage()
  await observer.goto('/runs/' + id)
  await expect(observer.getByText('实时连接', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: '运行记录', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择 ' + id.slice(0, 8) }).check()
  await screenshot(page, '10-run-list')
  await page.getByRole('button', { name: '批量删除 (1)' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(page.getByRole('checkbox', { name: '选择 ' + id.slice(0, 8) })).toHaveCount(0)
  expect((await request.get('/api/runs/' + id)).status()).toBe(404)
  await expect(observer.getByText('运行记录已删除', { exact: false })).toBeVisible()
  await observer.close()
  await page.getByRole('link', { name: '设置' }).click()
  await expect(page.getByRole('heading', { name: '联网工具' })).toBeVisible()
  await screenshot(page, '08-settings')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('article')).toHaveCount(6)
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390)
  await screenshot(page, '09-mobile')
})

test('真实运行 Markdown 高亮、表格与不可信链接安全展示', async ({ page, request }) => {
  const doc = emptyDocument('markdownTest')
  const input =
    '# Markdown 标题\n\n| Name | Value |\n| --- | --- |\n| test | 42 |\n\n```js\nconst answer = 42\n```\n\n[安全](https://example.com) [危险](javascript:alert(1)) ![远程图片](https://example.com/x.png) <img src=x onerror=alert(1)>'
  const res = await request.post('/api/runs/draft', { data: { document: doc, input } })
  expect(res.status()).toBe(201)
  const run = (await res.json()) as WorkflowRun
  await page.goto('/runs/' + run.id)
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await expect(
    page.locator('.run-markdown').getByRole('heading', { name: 'Markdown 标题', exact: true }),
  ).toBeVisible()
  await expect(page.locator('.run-markdown table')).toBeVisible()
  await expect(page.locator('.run-markdown .hljs')).toBeVisible()
  await expect(page.getByRole('link', { name: '安全' })).toHaveAttribute(
    'href',
    'https://example.com/',
  )
  await expect(page.getByRole('link', { name: '危险' })).toHaveCount(0)
  await expect(page.locator('.run-markdown img')).toHaveCount(0)
})

test('长产物完整 JSON 导出、DAG 与时间线选中同步、移动端阅读和返工切换重置', async ({
  page,
  request,
}) => {
  const output = {
    text:
      '# 最终交付\n\n' +
      '长正文段落与真实证据。\n\n'.repeat(500) +
      '\n| 表头 | 内容 |\n| --- | --- |\n| 一 | ' +
      '长字段'.repeat(60) +
      ' |\n\n```js\nconst value = "' +
      'x'.repeat(200) +
      '"\n```\n\n末尾证据',
    structured: { summary: '完整结构化字段', evidence: 'JSON 末尾证据' },
  }
  const doc = emptyDocument('p1_long_artifact', '长产物阅读')
  doc.definition.nodes.splice(1, 0, {
    ...defaultNode('task', 'artifact'),
    config: { value: output, delayMs: 0 },
  })
  doc.meta.artifact = { title: '最终交付', type: 'task' }
  doc.layout.nodes.artifact = { x: 200, y: 100 }
  doc.definition.edges = [
    { from: 'start', to: 'artifact' },
    { from: 'artifact', to: 'end' },
  ]
  const res = await request.post('/api/runs/draft', {
    data: {
      document: doc,
      input: '# 用户长任务\n\n' + '阅读长产物。\n\n'.repeat(500) + '\n用户任务末尾',
    },
  })
  expect(res.status()).toBe(201)
  const parent = ((await res.json()) as WorkflowRun).id
  await page.goto('/runs/' + parent)
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await page.getByRole('tab', { name: '原始输出 (JSON)', exact: true }).click()
  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON', exact: true }).click()
  const download = await downloadEvent
  expect(download.suggestedFilename()).toMatch(/\.json$/)
  const { readFileSync } = await import('node:fs')
  expect(JSON.parse(readFileSync(await download.path(), 'utf8'))).toEqual(output)
  await screenshot(page, 'p1-e-full-json')
  await page.getByRole('tab', { name: '预览 (Markdown)', exact: true }).click()
  await page.locator('[data-node-id=artifact]').click()
  await expect(page.locator('[data-node-id=artifact]')).toHaveAttribute('aria-pressed', 'true')
  const actualInput = page.getByRole('region', { name: '实际输入' })
  await actualInput.getByRole('button', { name: '展开长内容 · 用户任务' }).click()
  await expect(
    actualInput.locator('.run-markdown').getByRole('heading', { name: '用户长任务' }),
  ).toBeVisible()
  await expect(actualInput).toContainText('用户任务末尾')
  await expect(actualInput.locator('pre')).toHaveCount(0)
  await actualInput.getByRole('button', { name: '折叠长内容 · 用户任务' }).click()
  await page.getByRole('tab', { name: 'DAG 流程' }).click()
  await expect(node(page, 'artifact')).toHaveClass(/selected/)
  await page.getByRole('tab', { name: '时间线' }).click()
  await expect(page.locator('[data-node-id=artifact]')).toHaveAttribute('aria-pressed', 'true')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('tab', { name: '运行结果' }).click()
  await expect(page.locator('.run-markdown table')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390)
  await page.locator('.run-markdown pre').scrollIntoViewIfNeeded()
  await expect.poll(() => page.locator('main').evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await screenshot(page, 'p1-e-mobile-long')
  await page.setViewportSize({ width: 1440, height: 900 })
  const childRes = await request.post('/api/runs/' + parent + '/rework', {
    data: { target: 'artifact', feedback: '按原配置重新执行' },
  })
  expect(childRes.status()).toBe(201)
  const child = ((await childRes.json()) as WorkflowRun).id
  await page.goto('/runs/' + child)
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await page.locator('[data-node-id=artifact]').click()
  await page.getByRole('tab', { name: 'DAG 流程' }).click()
  await page.getByRole('link', { name: '查看上一版及验收结果' }).click()
  await expect(page.getByRole('heading', { name: '最终结果' })).toBeVisible()
  await expect(page.getByRole('tab', { name: '时间线' })).toHaveAttribute('aria-selected', 'true')
  await screenshot(page, 'p1-e-rework-reset')
})

test('内容生产实际修订后的最终交付优先，原初稿与独立审稿保持冻结记录', async ({
  page,
  request,
}) => {
  const res = await request.post('/api/runs/template/content', {
    data: { input: 'P1_CONTENT_DELIVERY 撰写 DAG 技术文章' },
  })
  expect(res.status()).toBe(201)
  const id = ((await res.json()) as WorkflowRun).id
  await page.goto('/runs/' + id)
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await expect(
    page.locator('main aside').getByRole('heading', { name: '最终修订版' }),
  ).toBeVisible()
  await expect(page.locator('main aside .run-markdown')).not.toContainText('初稿：DAG 文章')
  const run = (await (await request.get('/api/runs/' + id)).json()) as WorkflowRun
  expect(run.nodes.draft?.output).toMatchObject({ text: '初稿：DAG 文章' })
  expect(run.nodes.reviewer?.output).toMatchObject({ text: '独立审稿意见：补充 DAG 依赖证据' })
  expect(run.nodes.end?.output).toMatchObject({
    revision: { text: expect.stringContaining('最终修订版') },
    verify: { passed: true },
  })
  await screenshot(page, 'p1-a-final-revised-content')
})
