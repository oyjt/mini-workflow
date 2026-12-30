import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { defaultNode, emptyDocument, documentSchema } from '../../studio/document.ts'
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

test('网页分析仅网址；实际提取失败后才可补录并创建独立运行', async ({ page, request }) => {
  await page.goto('/')
  const card = page.locator('article').filter({ hasText: '网页分析' })
  await card.getByRole('button', { name: '运行', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('tablist')).toHaveCount(0)
  await expect(page.getByLabel('粘贴文章正文')).toHaveCount(0)
  await expect(page.getByLabel('工作流输入')).toBeVisible()
  await expect(page.getByRole('dialog').getByText('文章网址', { exact: true })).toHaveCount(0)
  const manual = { source: 'manual', text: '原文' }
  expect(
    (await request.post('/api/runs/template/knowledge', { data: { input: manual } })).status(),
  ).toBe(400)
  await expect(page.getByRole('tab', { name: 'JSON 输入', exact: true })).toHaveCount(0)
  await capture(page, 'task-input-webpage')
  await page.getByLabel('工作流输入').fill('帮我总结这篇新闻 https://www.ithome.com/1/047/749.htm')
  await page.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('失败')
  const failedId = page.url().split('/').at(-1)!
  const old = (await (await request.get('/api/runs/' + failedId)).json()) as WorkflowRun
  expect(
    (
      await request.post('/api/runs/' + failedId + '/article-fallback', {
        data: { ...manual, url: 'https://example.org/unrelated' },
      })
    ).status(),
  ).toBe(400)
  await page.locator('[data-node-id=read]').click()
  await expect(page.locator('main aside')).toContainText('Tavily 未能读取')
  await capture(page, 'tavily-extract-failed')
  await page.getByRole('button', { name: '粘贴原文重试' }).click()
  await expect(page.getByRole('dialog').getByRole('tablist', { name: '输入方式' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '高级输入（JSON）' })).toHaveCount(0)
  await expect(page.getByLabel('任务要求（可选）')).toHaveValue(old.input as string)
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
  expect(next.input).toMatchObject({ task: old.input })
  await expect(page.getByRole('button', { name: '粘贴原文重试' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '重新运行', exact: true })).toBeDisabled()
  expect(
    (await request.post('/api/runs/' + newId + '/article-fallback', { data: manual })).status(),
  ).toBe(400)
  expect(
    (
      await request.post('/api/runs/draft', {
        data: { document: next.metadata, input: next.input },
      })
    ).status(),
  ).toBe(400)

  expect(await (await request.get('/api/runs/' + failedId)).json()).toEqual(old)
  await expect(page.getByTestId('verification-status')).toHaveText('验收通过')
  await page.locator('[data-node-id=read]').click()
  await expect(page.locator('main aside')).toContainText('用户提供原文，未独立联网验证')
  await capture(page, 'p0-c-manual-success')
  const oldManual = documentSchema.parse(next.metadata)
  oldManual.definition.id = 'p0-old-manual-copy'
  oldManual.name = '历史手动原文副本'
  oldManual.version = 0
  expect((await request.post('/api/workflows', { data: oldManual })).status()).toBe(201)
  await page.goto('/workflows')
  await page
    .locator('article')
    .filter({ hasText: oldManual.name })
    .getByRole('button', { name: '运行', exact: true })
    .click()
  await expect(page.getByRole('dialog')).toContainText('不能直接新运行')
  await expect(page.getByRole('button', { name: '开始执行' })).toHaveCount(0)
  await page.getByRole('button', { name: '取消', exact: true }).click()
  expect(
    (
      await request.post('/api/runs/draft', {
        data: { document: oldManual, input: 'https://example.com/article' },
      })
    ).status(),
  ).toBe(400)
  await page.goto('/')
  await card.getByRole('button', { name: '运行', exact: true }).click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  const structuredTask = { url: 'https://www.ithome.com/1/047/749.htm', task: '保留明确的任务要求' }
  // 结构值仅作为真实 API/历史数据，不再存在用户输入编辑器。
  const response = await request.post('/api/runs/template/knowledge', {
    data: { input: structuredTask },
  })
  expect(response.status()).toBe(201)
  await page.goto('/runs/' + (await response.json()).id)
  await expect(page.getByTestId('run-status')).toHaveText('失败')
  await page.getByRole('button', { name: '粘贴原文重试' }).click()
  await expect(page.getByLabel('任务要求（可选）')).toHaveValue(structuredTask.task)
  await expect(page.getByLabel('来源网址（可选，只作标记）')).toHaveValue(structuredTask.url)
  await page.getByLabel('粘贴文章正文').fill('用户提供的原文：DAG 按依赖调度。')
  await page.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  const structuredNext = (await (
    await request.get('/api/runs/' + page.url().split('/').at(-1))
  ).json()) as WorkflowRun
  expect(structuredNext.input).toMatchObject({ source: 'manual', ...structuredTask })
  await page.goto('/')
  await card.getByRole('button', { name: '运行', exact: true }).click()
  await page.getByLabel('工作流输入').fill('https://example.com/article')
  await page.getByRole('button', { name: '开始执行' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await expect(page.getByTestId('verification-status')).toHaveText('验收通过')
  await expect(page.getByRole('button', { name: '粘贴原文重试' })).toHaveCount(0)
  await capture(page, 'p0-c-url-success')
  await page.locator('[data-node-id=verify]').click()
  const aside = page.locator('main aside')
  const copy = aside.getByRole('button', { name: '复制 JSON', exact: true })
  const download = aside.getByRole('button', { name: '导出 JSON', exact: true })
  for (const control of [copy, download]) {
    await expect(control).toHaveAttribute('data-variant', 'ghost')
    await expect(control).toHaveAttribute('data-size', 'icon-sm')
    await expect(control).toHaveCSS('border-top-width', '0px')
  }
  await copy.scrollIntoViewIfNeeded()
  await capture(page, 'knowledge-artifact-actions')
  const settings = page.getByRole('region', { name: '节点配置' })
  await expect(settings).toContainText('知识总结')
  await expect(settings).toContainText('远程网页提取')
  await expect(settings).toContainText('最多 2 次')
  await expect(settings).toContainText('摘要忠实于实际摘录')
  await expect(settings).not.toContainText('evidenceSource')
  await settings.scrollIntoViewIfNeeded()
  await capture(page, 'knowledge-config-readable')
  await page.setViewportSize({ width: 390, height: 844 })
  await settings.scrollIntoViewIfNeeded()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390)
  await capture(page, 'knowledge-config-mobile')
  await page.setViewportSize({ width: 1440, height: 900 })
})

test('人工核实等待汇合时拒绝缺失字段，确认后恢复真实调度', async ({ page, request }) => {
  const doc = emptyDocument('p0-reconcile-join', '人工核实汇合测试')
  doc.definition.nodes.splice(
    1,
    0,
    {
      ...defaultNode('agent', 'source'),
      timeoutMs: 100,
      config: {
        prompt: 'P0_RECONCILE_TIMEOUT',
        outputFields: [{ name: 'heading', description: '标题' }],
      },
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
  await expect(page.getByLabel('核实依据')).not.toBeVisible()
  await page.getByRole('button', { name: '高级：已取得实际输出' }).click()
  await page.getByLabel('核实依据').fill('已拿到实际产物')
  await page.getByLabel('实际产物正文').fill('实际正文')
  await expect(page.getByRole('button', { name: '确认实际结果' })).toBeDisabled()
  await page.getByLabel('heading', { exact: true }).fill('实际标题')
  await expect(page.getByRole('button', { name: '确认实际结果' })).toBeEnabled()
  await page.getByRole('button', { name: '确认实际结果' }).click()
  await expect(page.getByRole('alert')).toContainText('evidence')
  await expect(page.getByTestId('run-status')).toHaveText('需核实')
  await capture(page, 'p0-reconcile-join-rejected')
  await page.getByRole('button', { name: '复杂产物：使用 JSON' }).click()
  await expect(page.getByLabel('核实输出')).toHaveValue(
    '{"text":"实际正文","structured":{"heading":"实际标题"}}',
  )
  await page.getByLabel('核实输出').fill('null')
  await expect(page.getByRole('button', { name: '确认实际结果' })).toBeDisabled()
  await page
    .getByLabel('核实输出')
    .fill('{"text":"实际正文","structured":{"heading":"实际标题"},"evidence":[]}')
  await page.getByRole('button', { name: '确认实际结果' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('已暂停')
  await expect(
    page.getByText('核实决定已经记录，还有人工审批待处理。处理审批后点击顶部「恢复」。'),
  ).toBeVisible()
  await page.getByRole('button', { name: '处理 并行审批 · 待审批' }).click()
  await page.getByRole('button', { name: '批准', exact: true }).click()
  await page.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await capture(page, 'p0-reconcile-join-resumed')
})

test('验收超时：无需填写 JSON 即可取消、授权一次重试或按失败处理，不能伪造通过', async ({
  page,
  request,
}) => {
  const start = async (marker: string) => {
    const doc = emptyDocument('p0-verify-recovery', '知识总结验收恢复')
    doc.definition.nodes.splice(
      1,
      0,
      { ...defaultNode('task', 'article'), config: { value: { text: '正文' }, delayMs: 0 } },
      { ...defaultNode('task', 'summary'), config: { value: { text: '正文总结' }, delayMs: 0 } },
      {
        ...defaultNode('verify', 'verify'),
        timeoutMs: 100,
        config: { mode: 'judge', source: 'summary', criteria: [marker] },
      },
    )
    for (const [id, type, title] of [
      ['article', 'task', '远程网页提取'],
      ['summary', 'task', '知识总结'],
      ['verify', 'verify', '事实与来源验收'],
    ] as const) {
      doc.meta[id] = { type, title }
      doc.layout.nodes[id] = { x: 100, y: 100 + Object.keys(doc.layout.nodes).length * 100 }
    }
    doc.definition.edges = [
      { from: 'start', to: 'article' },
      { from: 'article', to: 'summary' },
      { from: 'summary', to: 'verify' },
      { from: 'verify', to: 'end' },
    ]
    const res = await request.post('/api/runs/draft', {
      data: { document: doc, input: '测试知识总结' },
    })
    expect(res.status()).toBe(201)
    const run = (await res.json()) as WorkflowRun
    await page.goto('/runs/' + run.id)
    await expect(page.getByTestId('run-status')).toHaveText('需核实')
    await expect(page.getByRole('heading', { name: '事实与来源验收 · 执行超时' })).toBeVisible()
    await expect(page.getByText('每次执行限时 0.1 秒 · 已尝试 1 次')).toBeVisible()
    await expect(page.getByRole('button', { name: '重试并继续' })).toBeEnabled()
    await expect(page.getByRole('button', { name: '按失败处理', exact: true })).toBeEnabled()
    await expect(page.getByLabel('核实依据')).toHaveCount(0)
    await expect(page.getByLabel('核实输出')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '确认实际结果' })).toHaveCount(0)
    return run.id
  }
  const get = async (id: string) =>
    (await (await request.get('/api/runs/' + id)).json()) as WorkflowRun
  const id = await start('P0_VERIFY_RETRY')
  const old = await get(id)
  const fake = await request.post('/api/runs/' + id + '/nodes/verify/reconcile', {
    data: {
      action: 'succeeded',
      expectedAttempt: 1,
      reason: '未经实际验收的尝试',
      output: { passed: true, checks: [] },
    },
  })
  expect(fake.status()).toBe(400)
  expect(await get(id)).toEqual(old)
  await capture(page, 'verify-recovery-simple')
  const input = page.getByRole('region', { name: '实际输入' })
  await expect(input).toContainText('用户任务')
  await expect(input).not.toContainText('config')
  await input.getByRole('button', { name: '上游产物 · 1 个节点' }).click()
  await expect(input).toContainText('知识总结')
  await expect(input).toContainText('正文总结')
  const config = page.getByRole('region', { name: '节点配置' })
  await expect(config).toContainText('AI 验收（LLM Judge）')
  await expect(config).toContainText('知识总结')
  await expect(config).toContainText('验收标准')
  await expect(config).not.toContainText('criteria')
  await expect(config).not.toContainText('P0_VERIFY_FAIL')
  await config.scrollIntoViewIfNeeded()
  await capture(page, 'verify-config-readable')
  await page.getByRole('button', { name: '原始节点数据（JSON 调试）' }).click()
  const raw = page.getByText('"mode": "judge"', { exact: false }).last()
  await expect(raw).toBeVisible()
  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON', exact: true }).last().click()
  const download = await downloadEvent
  const { readFileSync } = await import('node:fs')
  const debug = JSON.parse(readFileSync(await download.path(), 'utf8'))
  expect(debug.input).toEqual(old.nodes.verify?.input)
  expect(debug.attempts).toEqual(old.nodes.verify?.attemptHistory)
  await page.getByRole('button', { name: '原始节点数据（JSON 调试）' }).click()
  await page.getByRole('button', { name: '重试并继续' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('可能重复产生模型费用或外部副作用')
  await dialog.getByRole('button', { name: '取消' }).click()
  expect(await get(id)).toEqual(old)
  await page.getByRole('button', { name: '重试并继续' }).click()
  await capture(page, 'verify-retry-confirm')
  await dialog.getByRole('button', { name: '确认重试并继续' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  const done = await get(id)
  expect(done.nodes.verify).toMatchObject({
    status: 'succeeded',
    attempts: 2,
    reconciliation: {
      action: 'retry',
      attempt: 1,
      reason: expect.stringContaining('用户确认授权一次重试'),
    },
  })
  expect(done.definition).toEqual(old.definition)
  expect(done.nodes.article).toEqual(old.nodes.article)
  expect(done.nodes.summary).toEqual(old.nodes.summary)
  expect(done.nodes.verify?.attemptHistory?.map((a) => a.status)).toEqual([
    'uncertain',
    'succeeded',
  ])
  await expect(page.getByTestId('verification-status')).toHaveText('验收通过')
  await capture(page, 'verify-recovery-success')

  const failedId = await start('P0_VERIFY_FAIL')
  await page.getByRole('button', { name: '重试并继续', exact: true }).click()
  await dialog.getByRole('button', { name: '确认重试并继续' }).click()
  await expect(page.getByText('每次执行限时 0.1 秒 · 已尝试 2 次')).toBeVisible()
  await expect(page.getByTestId('run-status')).toHaveText('需核实')
  await expect(
    page.getByText('当前运行使用冻结的超时配置。若连续超时', { exact: false }),
  ).toBeVisible()
  await capture(page, 'verify-recovery-repeated-timeout')
  await page.getByRole('button', { name: '按失败处理', exact: true }).click()
  await dialog.getByRole('button', { name: '确认按失败处理' }).click()
  await expect(page.getByTestId('run-status')).toHaveText('失败')
  const failed = await get(failedId)
  expect(failed.nodes.verify).toMatchObject({
    status: 'failed',
    attempts: 2,
    reconciliation: {
      action: 'failed',
      attempt: 2,
      reason: expect.stringContaining('用户确认按失败处理'),
    },
  })
  await expect(page.getByTestId('verification-status')).not.toHaveText('验收通过')
  expect((await get(failedId)).nodes.verify?.attemptHistory?.map((item) => item.status)).toEqual([
    'uncertain',
    'uncertain',
  ])
})
