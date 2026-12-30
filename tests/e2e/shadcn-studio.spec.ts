import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { documentSchema } from '../../studio/document.ts'
import type { WorkflowRun } from '../../src/types.ts'

async function screenshot(page: Page, name: string) {
  const dir = process.env.STUDIO_SCREENSHOTS
  if (dir) {
    mkdirSync(dir, { recursive: true })
    await page.screenshot({ path: dir + '/' + name + '.png', animations: 'disabled' })
  }
}
async function checkViewport(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize()!.width)
}

/** 检查真实渲染像素而非仅选中状态：DAG 画布此前遮挡越界的紫色指示线。 */
async function checkRunTabIndicator(page: Page, label: string) {
  const tabList = page.getByRole('tablist', { name: '运行视图' })
  const tab = tabList.getByRole('tab', { name: label, exact: true })
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(tabList.locator('[aria-selected=true]')).toHaveCount(1)
  await tab.evaluate((element) => (element as HTMLElement).blur())
  const line = await tab.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const border = parseFloat(getComputedStyle(element).borderBottomWidth)
    const after = getComputedStyle(element, '::after')
    return {
      x: Math.floor(rect.left + rect.width / 2),
      y: Math.floor(rect.bottom - border - parseFloat(after.bottom) - parseFloat(after.height) / 2),
      tabBottom: rect.bottom,
      panelTop: document.querySelector('[data-slot=tabs-content]')!.getBoundingClientRect().top,
      color: after.backgroundColor,
      opacity: after.opacity,
      height: parseFloat(after.height),
    }
  })
  expect(line.height).toBe(2)
  expect(line.opacity).toBe('1')
  expect(line.y).toBeLessThan(line.tabBottom)
  expect(line.y).toBeLessThan(line.panelTop)
  const png = (await page.screenshot({ animations: 'disabled', scale: 'css' })).toString('base64')
  const pixels = await page.evaluate(
    async ({ png, x, y, color }) => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + png
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      const context = canvas.getContext('2d')!
      context.drawImage(image, x, y, 1, 1, 0, 0, 1, 1)
      const actual = Array.from(context.getImageData(0, 0, 1, 1).data)
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      return { actual, expected: Array.from(context.getImageData(0, 0, 1, 1).data) }
    },
    { png, x: line.x, y: line.y, color: line.color },
  )
  expect(pixels.actual).toEqual(pixels.expected)
}

async function checkRunTabs(page: Page, screenshotName: string) {
  const list = page.getByRole('tablist', { name: '运行视图' })
  for (const [label, key] of [
    ['时间线', 'timeline'],
    ['DAG 流程', 'dag'],
    ['运行结果', 'result'],
  ] as const) {
    await list.getByRole('tab', { name: label, exact: true }).click()
    await checkRunTabIndicator(page, label)
    if (key === 'dag') await expect(page.locator('.react-flow__node')).toHaveCount(5)
    if (key !== 'timeline') await screenshot(page, 'run-tabs-' + key + '-' + screenshotName)
  }
  await list.getByRole('tab', { name: '时间线', exact: true }).click()
}

/** 独立品牌色保持原 violet-600 / violet-400，不随主按钮配色变化。 */
async function checkBrand(page: Page, dark: boolean) {
  const logo = page.getByRole('link', { name: 'mini-workflow', exact: true }).locator('svg')
  const expected = dark ? 'oklch(70.2% 0.183 293.541)' : 'oklch(54.1% 0.281 293.009)'
  const normalized = await page.evaluate((color) => {
    const probe = document.createElement('span')
    probe.style.color = color
    document.body.appendChild(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return value
  }, expected)
  await expect(logo).toBeVisible()
  await expect(logo).toHaveCSS('color', normalized)
  await expect(logo).toHaveCSS('stroke', normalized)
  const palette = await page.evaluate(() => {
    const tokens = getComputedStyle(document.documentElement)
    return {
      primary: tokens.getPropertyValue('--primary').trim(),
      ring: tokens.getPropertyValue('--ring').trim(),
    }
  })
  expect(palette).toEqual(
    dark ? { primary: '#a78bfa', ring: '#9f96ef' } : { primary: '#7c3aed', ring: '#8b80e8' },
  )
}

test('shadcn Studio 共享主题与实际无障碍交互：键盘标签、菜单、审批式删除、明暗及移动页面', async ({
  page,
  request,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '开始一个任务' })).toBeVisible()
  await expect(page.getByLabel('任务描述')).toHaveAttribute('data-slot', 'textarea')
  await expect(page.getByLabel('任务类别')).toHaveAttribute('data-slot', 'select-trigger')
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--background').trim(),
      ),
    )
    .toBe('#f8f9fb')
  await checkBrand(page, false)
  await expect(
    page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '首页' }),
  ).toHaveAttribute('data-slot', 'sidebar-menu-button')
  await page.getByRole('button', { name: '折叠侧栏' }).click()
  await expect(page.locator('[data-slot="sidebar-gap"]')).toHaveCSS('width', '48px')
  await page.getByRole('button', { name: '展开侧栏' }).click()
  await expect(page.locator('[data-slot="sidebar-gap"]')).toHaveCSS('width', '208px')
  await expect(page.getByRole('button', { name: '运行', exact: true }).first()).toHaveCSS(
    'color',
    'rgb(124, 58, 237)',
  )
  await page.getByLabel('任务类别').click()
  await expect(page.getByRole('option', { name: '网页分析' })).toBeVisible()
  await screenshot(page, 'shadcn-select-light')
  await page.keyboard.press('Escape')
  await screenshot(page, 'shadcn-home-light')

  const template = documentSchema.parse(
    await (await request.get('/api/templates/knowledge')).json(),
  )
  const doc = documentSchema.parse(
    await (await request.post('/api/workflows', { data: template })).json(),
  )
  for (const category of ['research', 'software', 'review', 'content', 'evaluation']) {
    const template = documentSchema.parse(
      await (await request.get('/api/templates/' + category)).json(),
    )
    expect((await request.post('/api/workflows', { data: template })).status()).toBe(201)
  }
  await page.goto('/workflows/' + doc.definition.id)
  await page.locator('.react-flow__node[data-id="read"]').click()
  const basic = page.getByRole('tab', { name: '基础配置' })
  const io = page.getByRole('tab', { name: '输入输出' })
  await basic.focus()
  await page.keyboard.press('ArrowRight')
  await expect(io).toBeFocused()
  expect(
    await io.evaluate((el) => {
      const style = getComputedStyle(el)
      return style.outlineStyle !== 'none' || style.boxShadow !== 'none'
    }),
  ).toBe(true)
  await expect(basic).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(io).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: '高级 JSON 配置' }).click()
  await expect(page.getByLabel('字段绑定 (JSON)')).toBeVisible()
  await page.getByRole('button', { name: '高级 JSON 配置' }).click()
  await expect(page.getByLabel('字段绑定 (JSON)')).not.toBeVisible()
  const advanced = page.getByRole('tab', { name: '高级', exact: true })
  await advanced.click()
  await expect(page.getByLabel('Tavily 网页提取')).toBeChecked()
  await expect(page.getByLabel('Tavily 网页提取')).toHaveAttribute('data-slot', 'checkbox')
  await expect(page.getByLabel('节点配置 (JSON)')).toHaveAttribute('data-slot', 'textarea')
  await screenshot(page, 'shadcn-editor-light')
  await page.getByRole('button', { name: '更多操作' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: '校验' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '更多操作' })).toBeFocused()

  // 实际持久化路径使用本地 fixture 和手动原文，不向外部模型或 Tavily 发请求。
  const response = await request.post('/api/runs/template/knowledge', {
    data: { input: { source: 'manual', title: '主题验证原文', text: '测试材料，DAG 依赖调度。' } },
  })
  expect(response.status()).toBe(201)
  const run = (await response.json()) as WorkflowRun
  await page.goto('/runs/' + run.id)
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await expect(page.getByTestId('run-status')).toHaveAttribute('data-slot', 'badge')
  await checkRunTabIndicator(page, '时间线')
  await screenshot(page, 'shadcn-run-light')
  const runViewList = page.getByRole('tablist', { name: '运行视图' })
  const dagTab = runViewList.getByRole('tab', { name: 'DAG 流程', exact: true })
  await dagTab.click()
  await expect(page.locator('.react-flow__node')).toHaveCount(5)
  await checkRunTabIndicator(page, 'DAG 流程')
  await screenshot(page, 'shadcn-dag-light')
  // 手动激活模式：方向键仅移动焦点，Enter 确认切换后才出现选中线。
  await dagTab.focus()
  await page.keyboard.press('ArrowRight')
  const resultTab = runViewList.getByRole('tab', { name: '运行结果', exact: true })
  await expect(resultTab).toBeFocused()
  await expect(dagTab).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await checkRunTabIndicator(page, '运行结果')
  await screenshot(page, 'run-tabs-result-light')
  await runViewList.getByRole('tab', { name: '时间线', exact: true }).click()
  await checkRunTabIndicator(page, '时间线')
  await page.getByRole('link', { name: '运行记录' }).click()
  await expect(page.locator('[data-slot="table"]')).toBeVisible()
  await screenshot(page, 'shadcn-runs-light')
  const checkQueryFields = async (vertical: boolean) => {
    const fields = await page.locator('.run-query-grid > div:has(label)').evaluateAll((items) =>
      items.map((item) => {
        const label = item.querySelector('label')!.getBoundingClientRect()
        const control = item.children[1]!.getBoundingClientRect()
        return { label: label.toJSON(), control: control.toJSON() }
      }),
    )
    expect(fields).toHaveLength(4)
    for (const field of fields) {
      if (vertical) expect(field.control.top).toBeGreaterThanOrEqual(field.label.bottom - 1)
      else
        expect(
          Math.abs(
            field.label.y + field.label.height / 2 - field.control.y - field.control.height / 2,
          ),
        ).toBeLessThan(1)
    }
    await expect(page.getByRole('button', { name: '查询', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '重置', exact: true })).toBeEnabled()
    await checkViewport(page)
  }
  await checkQueryFields(false)
  await expect(page.locator('.run-query-grid')).toHaveCSS(
    'grid-template-columns',
    /px.*px.*px.*px.*px/,
  )
  for (const width of [1280, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    await checkQueryFields(false)
    await screenshot(page, 'query-' + width + '-light')
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: '运行操作 ' + run.id.slice(0, 8) }).click()
  await expect(page.getByRole('menuitem', { name: '重新运行' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: '查看详情' })).toHaveCount(0)
  await screenshot(page, 'shadcn-run-menu-light')
  await page.keyboard.press('Escape')
  await page.getByRole('checkbox', { name: '选择 ' + run.id.slice(0, 8) }).check()
  await page.getByRole('button', { name: '批量删除 (1)' }).click()
  const alert = page.getByRole('alertdialog')
  await expect(alert).toBeVisible()
  await screenshot(page, 'shadcn-delete-light')
  await expect(alert.getByRole('button', { name: '取消' })).toBeFocused()
  await alert.getByRole('button', { name: '取消' }).click()
  await expect(alert).toHaveCount(0)
  expect((await request.get('/api/runs/' + run.id)).status()).toBe(200)

  await page.getByRole('link', { name: '设置' }).click()
  await expect(page.locator('[data-slot="card"]')).toHaveCount(4)
  await screenshot(page, 'shadcn-settings-light')
  await page.getByTitle('切换主题').click()
  await page.getByTitle('切换主题').click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--background').trim(),
      ),
    )
    .toBe('#15171c')
  await screenshot(page, 'shadcn-settings-dark')
  await page.goto('/workflows/' + doc.definition.id)
  await page.locator('.react-flow__node[data-id="read"]').click()
  await advanced.click()
  await screenshot(page, 'shadcn-editor-dark')
  await page.goto('/runs/' + run.id)
  await expect(page.getByTestId('run-status')).toHaveText('成功')
  await screenshot(page, 'shadcn-run-dark')
  await checkRunTabs(page, 'desktop-dark')
  await page.goto('/runs')
  await expect(page.locator('[data-slot="table"]')).toBeVisible()
  await screenshot(page, 'shadcn-runs-dark')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '开始一个任务' })).toBeVisible()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await checkBrand(page, true)
  await screenshot(page, 'shadcn-home-dark')
  await page.goto('/workflows')
  await expect(page.getByRole('heading', { name: '我的工作流' })).toBeVisible()
  await expect(page.locator('article').filter({ hasText: doc.name }).first()).toBeVisible()
  await expect(
    page
      .locator('article')
      .filter({ hasText: doc.name })
      .first()
      .getByRole('link', { name: '编辑' })
      .locator('svg'),
  ).toBeVisible()
  await screenshot(page, 'shadcn-workflows-dark')
  await page.goto('/workflows')
  await page
    .getByRole('button', { name: '工作流操作 ' + doc.name })
    .first()
    .click()
  await expect(page.getByRole('menuitem', { name: '复制' })).toBeVisible()
  await screenshot(page, 'shadcn-workflow-menu-dark')
  await page.keyboard.press('Escape')

  await page.setViewportSize({ width: 390, height: 844 })
  const routes = [
    ['/', 'home'],
    ['/workflows', 'workflows'],
    ['/workflows/' + doc.definition.id, 'editor'],
    ['/runs', 'runs'],
    ['/runs/' + run.id, 'run'],
    ['/settings', 'settings'],
  ] as const
  const verifyPage = async (file: string) => {
    if (file === 'home')
      await expect(page.getByRole('heading', { name: '开始一个任务' })).toBeVisible()
    if (file === 'workflows')
      await expect(page.locator('article').filter({ hasText: doc.name }).first()).toBeVisible()
    if (file === 'editor') {
      await expect(page.locator('.react-flow__node')).toHaveCount(5)
      await page.getByRole('button', { name: '适应画布' }).click()
      await expect(page.getByRole('tab', { name: '编辑' })).toHaveAttribute('aria-selected', 'true')
    }
    if (file === 'runs') await expect(page.locator('[data-slot="table"]')).toBeVisible()
    if (file === 'run') {
      await expect(page.getByTestId('run-status')).toHaveText('成功')
      const dark = await page.locator('html').evaluate((el) => el.classList.contains('dark'))
      await checkRunTabs(page, dark ? 'mobile-dark' : 'mobile-light')
    }
    if (file === 'settings') await expect(page.locator('[data-slot="card"]')).toHaveCount(4)
    await checkViewport(page)
  }
  for (const [url, file] of routes) {
    await page.goto(url)
    await verifyPage(file)
    await expect(page.locator('html')).toHaveClass(/dark/)
    await checkBrand(page, true)
    await screenshot(page, 'shadcn-mobile-dark-' + file)
  }
  // 官方移动 Sheet 可键盘关闭并把焦点返回顶部导航触发器。
  const mobileNavigation = page.getByRole('button', { name: '打开主导航' })
  await mobileNavigation.click()
  const sheet = page.getByRole('dialog', { name: '主导航' })
  await expect(sheet).toBeVisible()
  await screenshot(page, 'shadcn-mobile-dark-sidebar')
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(mobileNavigation).toBeFocused()
  await mobileNavigation.click()
  await sheet.getByRole('link', { name: '运行记录' }).click()
  await expect(page).toHaveURL('/runs')
  await expect(sheet).toHaveCount(0)
  await expect(page.locator('[data-slot=table]')).toBeVisible()
  await page.getByRole('button', { name: '运行日期范围' }).click()
  await expect(page.locator('[data-slot="popover-content"]')).toBeVisible()
  await checkQueryFields(true)
  await screenshot(page, 'shadcn-mobile-date-dark')
  await page.keyboard.press('Escape')
  await page.getByTitle('切换主题').click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  for (const [url, file] of routes) {
    await page.goto(url)
    await verifyPage(file)
    await expect(page.locator('html')).not.toHaveClass(/dark/)
    await checkBrand(page, false)
    await screenshot(page, 'shadcn-mobile-light-' + file)
  }
  expect(errors).toEqual([])
})
