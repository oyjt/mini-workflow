import { defaultNode, validateDocument } from './document.ts'
import type { StudioNodeType, WorkflowDocument } from './document.ts'
import type { EdgeDefinition, NodeDefinition } from '../src/types.ts'
type Item = {
  id: string
  type: StudioNodeType
  title: string
  x: number
  y: number
  patch?: Partial<NodeDefinition>
}
function example(
  id: string,
  name: string,
  items: Item[],
  edges: EdgeDefinition[],
): WorkflowDocument {
  return validateDocument({
    name,
    version: 0,
    definition: {
      id,
      nodes: items.map((i) => ({ ...defaultNode(i.type, i.id), ...i.patch })),
      edges,
    },
    layout: {
      nodes: Object.fromEntries(items.map((i) => [i.id, { x: i.x, y: i.y }])),
      viewport: { x: 20, y: 40, zoom: 1 },
      direction: 'TB',
    },
    meta: Object.fromEntries(items.map((i) => [i.id, { type: i.type, title: i.title }])),
  })
}
const n = (
  id: string,
  type: StudioNodeType,
  title: string,
  x: number,
  y: number,
  patch?: Partial<NodeDefinition>,
): Item => ({ id, type, title, x, y, patch })
const e = (from: string, to: string, when?: EdgeDefinition['when']): EdgeDefinition => ({
  from,
  to,
  ...(when ? { when } : {}),
})
const branch = (value: boolean) => ({ op: 'eq' as const, path: ['result'], value })
const begin = n('start', 'start', '开始', 300, 20),
  end = (y: number, patch?: Partial<NodeDefinition>) => n('end', 'end', '结束', 300, y, patch)
const agent = (
  id: string,
  title: string,
  x: number,
  y: number,
  prompt: string,
  simulateFailure = false,
) => n(id, 'agent', title, x, y, { config: { prompt, delayMs: 350, simulateFailure } })
export const studioExamples: WorkflowDocument[] = [
  example(
    'sequential',
    '顺序执行',
    [
      begin,
      n('task', 'task', '处理输入', 300, 180, {
        config: { value: { message: '完成' }, delayMs: 300 },
      }),
      end(340),
    ],
    [e('start', 'task'), e('task', 'end')],
  ),
  example(
    'parallel',
    '并行执行',
    [
      begin,
      n('left', 'task', '并行任务 A', 140, 180, { config: { delayMs: 600, value: 'A' } }),
      n('right', 'task', '并行任务 B', 460, 180, { config: { delayMs: 400, value: 'B' } }),
      end(340),
    ],
    [e('start', 'left'), e('start', 'right'), e('left', 'end'), e('right', 'end')],
  ),
  example(
    'conditional',
    '条件分支',
    [
      begin,
      n('condition', 'condition', '判断输入是否通过', 300, 180, {
        config: { rule: { op: 'eq', path: ['ok'], value: true }, source: 'start' },
      }),
      n('yes', 'task', '通过', 140, 340, { config: { value: '通过' } }),
      n('no', 'task', '未通过', 460, 340, { config: { value: '未通过' } }),
      end(500, { join: 'none_failed_min_one_success' }),
    ],
    [
      e('start', 'condition'),
      e('condition', 'yes', branch(true)),
      e('condition', 'no', branch(false)),
      e('yes', 'end'),
      e('no', 'end'),
    ],
  ),
  example(
    'approval',
    '人工审批',
    [
      begin,
      n('prepare', 'task', '准备材料', 300, 180, {
        config: { value: { document: '待审批材料' }, delayMs: 300 },
      }),
      n('approval', 'approval', '确认交付', 300, 340),
      end(500),
    ],
    [e('start', 'prepare'), e('prepare', 'approval'), e('approval', 'end')],
  ),
  example(
    'retry',
    '失败重试',
    [
      begin,
      n('retryTask', 'task', '第一次失败，自动重试', 300, 180, {
        config: { failAttempts: 1, delayMs: 150, value: '重试通过' },
        retry: { maxAttempts: 3, initialDelayMs: 400, multiplier: 2, maxDelayMs: 1000 },
      }),
      end(340),
    ],
    [e('start', 'retryTask'), e('retryTask', 'end')],
  ),
  example(
    'recovery',
    '持久化恢复',
    [
      begin,
      n('saved', 'task', '已保存的执行结果', 300, 180, {
        config: { value: { receipt: 'local-receipt' }, delayMs: 300 },
      }),
      n('approval', 'approval', '重启后继续审批', 300, 340),
      end(500),
    ],
    [e('start', 'saved'), e('saved', 'approval'), e('approval', 'end')],
  ),
  example(
    'coding',
    '软件研发 Agent 工作流',
    [
      begin,
      agent('requirements', '需求分析', 300, 160, '分析需求：{{input}}'),
      agent('design', '技术设计', 300, 300, '根据需求输出技术设计：{{upstream.requirements}}'),
      agent('plan', '任务规划', 300, 440, '拆解设计任务：{{upstream.design}}'),
      agent('frontend', '前端开发', 140, 580, '模拟前端开发：{{upstream.plan}}'),
      agent('backend', '后端开发', 460, 580, '模拟后端开发：{{upstream.plan}}'),
      agent(
        'review',
        '代码审查',
        300,
        720,
        '审查前端 {{upstream.frontend}} 与后端 {{upstream.backend}}',
      ),
      agent('test', '自动化测试', 300, 860, '测试审查产物：{{upstream.review}}'),
      n('condition', 'condition', '测试结果', 300, 1000, {
        config: { source: 'test', rule: { op: 'eq', path: ['ok'], value: true } },
      }),
      n('approval', 'approval', '交付审批', 140, 1140),
      agent('report', '失败报告', 460, 1140, '记录测试失败结果：{{upstream.condition}}'),
      agent('delivery', '项目交付', 140, 1280, '根据人工批准生成交付记录：{{upstream.approval}}'),
      end(1420, { join: 'none_failed_min_one_success' }),
    ],
    [
      e('start', 'requirements'),
      e('requirements', 'design'),
      e('design', 'plan'),
      e('plan', 'frontend'),
      e('plan', 'backend'),
      e('frontend', 'review'),
      e('backend', 'review'),
      e('review', 'test'),
      e('test', 'condition'),
      e('condition', 'approval', branch(true)),
      e('condition', 'report', branch(false)),
      e('approval', 'delivery'),
      e('delivery', 'end'),
      e('report', 'end'),
    ],
  ),
]
