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
  const requests: URLSearchParams[] = []
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (url.pathname === '/api/runs/summary') requests.push(url.searchParams)
  })
  const tableRows = page.locator('table[data-slot=table] tbody tr')
  const query = page.getByRole('button', { name: '查询', exact: true })
  const reset = page.getByRole('button', { name: '重置', exact: true })
  await page.goto('/runs')
  await expect(query).toBeEnabled()
  await expect(tableRows).toHaveCount(10)
  const initialCount = requests.length
  await page.getByLabel('搜索任务名称或工作流').fill('设计对齐任务')
  await choose(page.getByLabel('工作流筛选'), '设计对齐专用流程')
  await choose(page.getByLabel('状态筛选'), 'succeeded')
  // 更改草稿后不应有新的 summary 请求（包括旧的防抖窗口）。
  await page.waitForTimeout(250)
  expect(requests).toHaveLength(initialCount)
  await query.click()
  await expect(page.getByText('共 12 条')).toBeVisible()
  expect(requests.at(-1)?.get('q')).toBe('设计对齐任务')
  expect(requests.at(-1)?.get('workflowName')).toBe('设计对齐专用流程')
  expect(requests.at(-1)?.get('status')).toBe('succeeded')
  expect(requests.at(-1)?.get('page')).toBe('1')
  await expect(tableRows).toHaveCount(10)

  // 分页、刷新只使用已经提交的筛选；编辑草稿不会影响当前记录。
  await page.getByLabel('搜索任务名称或工作流').fill('草稿：不应匹配')
  await page.getByRole('button', { name: '下一页' }).click()
  await expect(tableRows).toHaveCount(2)
  expect(requests.at(-1)?.get('q')).toBe('设计对齐任务')
  const refreshRequest = page.waitForRequest((req) => req.url().includes('/api/runs/summary?'))
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  const refreshParams = new URL((await refreshRequest).url()).searchParams
  expect(refreshParams.get('q')).toBe('设计对齐任务')
  expect(refreshParams.get('page')).toBe('2')
  await expect(query).toBeEnabled()
  await page.getByLabel('搜索任务名称或工作流').fill('设计对齐任务')
  await choose(page.getByLabel('每页条数'), '20')
  await expect(tableRows).toHaveCount(12)
  // 日历的「应用日期」只写草稿，确认查询时才发送浏览器本地整天边界。
  const datePicker = page.getByRole('dialog', { name: '选择运行日期范围' })
  const day = await page.evaluate(() => {
    const now = new Date()
    const fmt = (date: Date) =>
      new Intl.DateTimeFormat('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date)
    const old = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    return {
      priorStart: fmt(old),
      priorEnd: fmt(new Date(old.getFullYear(), old.getMonth(), 2)),
      todayStart: new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(),
      todayEnd: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - 1,
    }
  })
  const beforeDates = requests.length
  await page.getByRole('button', { name: '运行日期范围' }).click()
  await expect(datePicker).toBeVisible()
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({ path: process.env.STUDIO_SCREENSHOTS + '/shadcn-date-light.png' })
  await datePicker.getByRole('button', { name: '上个月' }).click()
  await datePicker.getByRole('button', { name: day.priorStart, exact: true }).click()
  await datePicker.getByRole('button', { name: day.priorEnd, exact: true }).click()
  await datePicker.getByRole('button', { name: '应用日期' }).click()
  await page.waitForTimeout(250)
  expect(requests).toHaveLength(beforeDates)
  await expect(tableRows).toHaveCount(12)
  await query.click()
  await expect(page.getByText('没有符合筛选条件的运行记录')).toBeVisible()
  const emptyCount = requests.length
  await page.getByRole('button', { name: '运行日期范围' }).click()
  await datePicker.getByRole('button', { name: '今天', exact: true }).click()
  await datePicker.getByRole('button', { name: '应用日期' }).click()
  await page.waitForTimeout(250)
  expect(requests).toHaveLength(emptyCount)
  const bounds = page.waitForRequest(
    (req) =>
      req.url().includes('/api/runs/summary?') && new URL(req.url()).searchParams.has('from'),
  )
  await page.getByLabel('搜索任务名称或工作流').press('Enter')
  const params = new URL((await bounds).url()).searchParams
  expect(Number(params.get('from'))).toBe(day.todayStart)
  expect(Number(params.get('to'))).toBe(day.todayEnd)
  await expect(tableRows).toHaveCount(12)
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + '/query-date-applied-light.png',
    })
  await page.getByRole('button', { name: '运行日期范围' }).click()
  await page.keyboard.press('Escape')
  await expect(datePicker).toHaveCount(0)
  const resetRequest = page.waitForRequest((req) => req.url().includes('/api/runs/summary?'))
  await reset.click()
  const resetParams = new URL((await resetRequest).url()).searchParams
  expect(resetParams.get('page')).toBe('1')
  for (const key of ['q', 'workflowName', 'status', 'from', 'to'])
    expect(resetParams.has(key)).toBe(false)
  await expect(page.getByLabel('搜索任务名称或工作流')).toHaveValue('')
  await expect(page.getByLabel('工作流筛选')).toContainText('全部工作流')
  await expect(page.getByLabel('状态筛选')).toContainText('全部状态')
  await expect(page.getByRole('button', { name: '运行日期范围' })).toHaveText('请选择日期范围')
  await expect(reset).toBeEnabled()
  await expect(query).toBeEnabled()
  await page.getByLabel('搜索任务名称或工作流').fill('设计对齐任务')
  await choose(page.getByLabel('工作流筛选'), '设计对齐专用流程')
  await query.click()
  await expect(tableRows).toHaveCount(12)
  const repeated = page.waitForRequest((req) => req.url().includes('/api/runs/summary?'))
  await query.click()
  expect(new URL((await repeated).url()).searchParams.get('q')).toBe('设计对齐任务')
  await expect(tableRows).toHaveCount(12)
  const row = page.locator('table[data-slot=table] tbody tr').filter({ hasText: '设计对齐任务 11' })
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
  await page.getByRole('button', { name: '运行操作 ' + child.slice(0, 8) }).click()
  await page.getByRole('menuitem', { name: '删除' }).click()
  await expect(page.getByRole('alertdialog').getByText('删除 2 条运行记录？')).toBeVisible()
  await expect(page.getByRole('button', { name: '确认删除' })).toBeDisabled()
  await page.getByText('一并选择完整返工谱系', { exact: false }).click()
  await expect(page.getByRole('button', { name: '确认删除' })).toBeEnabled()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  expect((await request.get('/api/runs/' + parent)).status()).toBe(200)
  expect((await request.get('/api/runs/' + child)).status()).toBe(200)
  await page.goto('/runs')
  await choose(page.getByLabel('工作流筛选'), '跨页返工测试')
  await page.getByRole('button', { name: '查询', exact: true }).click()
  await expect(page.getByText('共 13 条')).toBeVisible()
  await page.getByLabel('选择 ' + child.slice(0, 8)).check()
  await page.getByRole('button', { name: '下一页' }).click()
  await page.getByLabel('选择 ' + parent.slice(0, 8)).check()
  await expect(page.getByText('已选 2 项')).toBeVisible()
  // 即使重置筛选回到首页，也保留已明确选择的跨页谱系。
  await page.getByRole('button', { name: '重置', exact: true }).click()
  await expect(page.getByText('已选 2 项')).toBeVisible()
  await choose(page.getByLabel('工作流筛选'), '跨页返工测试')
  await page.getByRole('button', { name: '查询', exact: true }).click()
  await expect(page.getByText('共 13 条')).toBeVisible()
  await page.getByRole('button', { name: '下一页' }).click()
  await expect(page.getByLabel('选择 ' + parent.slice(0, 8))).toBeChecked()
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
  await expect(page.locator('table[data-slot=table] tbody tr')).toHaveCount(10)
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({ path: process.env.STUDIO_SCREENSHOTS + '/p1-d-run-list.png' })
})

test('首页近期运行真实查看、单条删除及刷新，保护审批和待核实记录', async ({ page, request }) => {
  const doc = emptyDocument('home_recent', '首页操作验证')
  const start = async (title: string, node: 'approval' | 'agent' | null, status: string) => {
    const draft = structuredClone(doc)
    if (node) {
      const work = defaultNode(node, 'work')
      draft.definition.nodes.splice(
        1,
        0,
        node === 'agent'
          ? { ...work, timeoutMs: 100, config: { prompt: 'P0_RECONCILE_TIMEOUT' } }
          : work,
      )
      draft.meta.work = { type: node, title: '待处理' }
      draft.layout.nodes.work = { x: 200, y: 100 }
      draft.definition.edges = [
        { from: 'start', to: 'work' },
        { from: 'work', to: 'end' },
      ]
    }
    const response = await request.post('/api/runs/draft', {
      data: { document: draft, input: title },
    })
    expect(response.status()).toBe(201)
    const id = ((await response.json()) as WorkflowRun).id
    await expect
      .poll(async () => (await (await request.get('/api/runs/' + id)).json()).status)
      .toBe(status)
    return id
  }
  const done = await start('首页待清理任务', null, 'succeeded')
  const waiting = await start('首页审批中任务', 'approval', 'waiting_approval')
  const uncertain = await start('首页需核实任务', 'agent', 'uncertain')
  await page.goto('/')
  const row = page.getByRole('link', { name: '首页待清理任务', exact: true }).locator('..')
  const view = row.getByRole('link', { name: '查看', exact: true })
  await expect(view.locator('svg')).toBeVisible()
  await view.click()
  await expect(page).toHaveURL('/runs/' + done)
  await page.goto('/')
  const menu = (id: string) => page.getByRole('button', { name: '运行操作 ' + id.slice(0, 8) })
  for (const id of [waiting, uncertain]) {
    await menu(id).click()
    await expect(page.getByRole('menuitem', { name: '删除' })).toBeDisabled()
    await expect(page.getByRole('menuitem', { name: '重新运行' })).toBeDisabled()
    await page.keyboard.press('Escape')
  }
  await menu(done).click()
  await expect(page.getByRole('menuitem', { name: '重新运行' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: '复制工作流' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /查看/ })).toHaveCount(0)
  if (process.env.STUDIO_SCREENSHOTS) {
    await page.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + '/home-recent-menu.png',
      fullPage: true,
    })
  }
  await page.getByRole('menuitem', { name: '删除' }).click()
  await expect(page.getByRole('button', { name: '确认删除' })).toBeEnabled()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  expect((await request.get('/api/runs/' + done)).status()).toBe(200)
  await page.setViewportSize({ width: 390, height: 844 })
  await menu(done).click()
  await page.getByRole('menuitem', { name: '删除' }).click()
  await expect(page.getByRole('button', { name: '确认删除' })).toBeEnabled()
  if (process.env.STUDIO_SCREENSHOTS) {
    await page.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + '/home-recent-mobile-delete.png',
    })
  }
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(row).toHaveCount(0)
  expect((await request.get('/api/runs/' + done)).status()).toBe(404)
  await page.reload()
  await expect(menu(waiting)).toBeVisible()
  await expect(menu(uncertain)).toBeVisible()
  await expect(row).toHaveCount(0)
  expect((await request.get('/api/runs/' + waiting)).status()).toBe(200)
  expect((await request.get('/api/runs/' + uncertain)).status()).toBe(200)
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390)
})
