import { z } from 'zod'
import type { EdgeDefinition, NodeDefinition } from '../src/types.ts'
import { defaultNode, type NodeMeta } from './document.ts'
import { agentConfigSchema, type VerifyConfig, type roles, type skills } from './agent.ts'

export const categorySchema = z.enum([
  'software',
  'knowledge',
  'review',
  'content',
  'research',
  'evaluation',
  'custom',
])
export const generationCategorySchema = z.enum(['auto', ...categorySchema.options])
export type TaskCategory = z.infer<typeof categorySchema>
export type GenerationCategory = z.infer<typeof generationCategorySchema>

export const categoryLabels: Record<TaskCategory, string> = {
  software: '软件开发',
  knowledge: '网页分析',
  research: '深度研究',
  evaluation: '技术方案评估',
  review: '代码审查',
  content: '内容生产',
  custom: '自由编排',
}
export const categoryExamples: Record<Exclude<TaskCategory, 'custom'>, string> = {
  research: '对给定材料开展多视角深度研究，核查证据并综合报告。',
  evaluation: '对输入的技术方案进行架构、风险和成本评估，生成带取舍建议的报告。',
  software: '设计软件研发流程：需求分析、架构、前后端并行、独立审查、验收和审批。',
  knowledge: '输入公开文章链接，提取正文、总结事实及来源，检查产物后交付。',
  review: '针对输入的代码或 diff，独立检查缺陷，归纳风险、定位和修复建议。',
  content: '根据主题和受众撰写内容，经独立编辑审查与验收后交付。',
}

/** 优先明确类别；自动模式只做透明的关键词路由，未命中仍允许自由生成。 */
export function classifyTask(prompt: string, category: GenerationCategory = 'auto'): TaskCategory {
  if (category !== 'auto') return category
  if (
    /技术方案评估|架构评估|方案对比|技术选型|technical evaluation|technology assessment/i.test(
      prompt,
    )
  )
    return 'evaluation'
  if (/深度研究|深度调研|deep research|research report/i.test(prompt)) return 'research'
  if (/软件开发|软件研发|全栈|前后端|研发流程|software development|full.?stack/i.test(prompt))
    return 'software'
  if (/代码审查|代码评审|安全审计|code review|review code|git diff/i.test(prompt)) return 'review'
  if (
    /知识收集|知识整理|网页分析|网页阅读|文章总结|公开文章|知识检索|article|research|https?:\/\//i.test(
      prompt,
    )
  )
    return 'knowledge'
  if (
    /内容生产|内容创作|写文章|公众号|文案|撰写|营销内容|copywriting|content writing/i.test(prompt)
  )
    return 'content'
  if (/开发|编程|实现功能|build an app|implement/i.test(prompt)) return 'software'
  return 'custom'
}

type TemplateNode = { definition: NodeDefinition; meta: NodeMeta }
export interface WorkflowTemplate {
  name: string
  nodes: TemplateNode[]
  edges: EdgeDefinition[]
}
const plain = (id: string, type: NodeMeta['type'], title: string): TemplateNode => ({
  definition: defaultNode(type, id),
  meta: { type, title },
})
function agent(
  id: string,
  title: string,
  role: keyof typeof roles,
  skill: (keyof typeof skills)[],
  prompt: string,
  upstream: string[] = [],
): TemplateNode {
  const node = plain(id, 'agent', title)
  // 原任务完整保留；只传直接前驱实际正文，不重复 Start 或运行技术元数据。
  node.definition.config = agentConfigSchema.parse({
    role,
    skills: skill,
    prompt,
    bindings: [
      { name: 'task', source: 'input', path: [] },
      ...upstream.map((nodeId) => ({ name: nodeId, source: 'upstream', nodeId, path: ['text'] })),
    ],
  })
  return node
}
function verify(id: string, title: string, config: VerifyConfig): TemplateNode {
  const node = plain(id, 'verify', title)
  node.definition.config = config
  return node
}
const edge = (from: string, to: string): EdgeDefinition => ({ from, to })
const edges = (...pairs: [string, string][]) => pairs.map(([from, to]) => edge(from, to))

/** 可信 DAG 骨架：模型只细化 Agent 的职责文字，不修改验收/审批/工具权限。 */
export function workflowTemplate(
  category: Exclude<TaskCategory, 'custom'>,
  searchEnabled = false,
): WorkflowTemplate {
  const start = plain('start', 'start', '开始'),
    end = plain('end', 'end', '结束')
  switch (category) {
    case 'research':
    case 'evaluation': {
      const research = category === 'research'
      const first = agent(
        'facts',
        research ? '材料证据分析' : '可行性分析',
        'researcher',
        ['source-check'],
        research
          ? searchEnabled
            ? '围绕主题使用模型原生搜索公开来源；逐项分析依据和缺口，仅引用实际检索资料。未检索到内容时如实说明。'
            : '逐项分析用户提供的材料、原文依据和缺口。不得编造搜索结果，当前没有通用搜索工具。'
          : '核对输入的需求、约束、架构选项及可行性。',
      )
      if (research && searchEnabled)
        first.definition.config = {
          ...agentConfigSchema.parse(first.definition.config),
          allowWebSearch: true,
        }
      const second = agent(
        'risk',
        research ? '独立反证与限制' : '风险与成本分析',
        'reviewer',
        ['source-check', 'architecture'],
        '独立识别反证、风险、未经核实的假设与成本；不得虚构实测或联网。',
      )
      const report = agent(
        'report',
        research ? '综合研究报告' : '技术评估报告',
        'analyst',
        ['requirements', 'source-check'],
        '综合两个视角，明确依据、冲突、结论、限制与下一步。',
        ['facts', 'risk'],
      )
      report.definition.config = {
        ...agentConfigSchema.parse(report.definition.config),
        outputFields: [
          { name: 'summary', description: '综合结论' },
          { name: 'evidence', description: '实际依据与限制' },
          { name: 'recommendation', description: '建议与待确认事项' },
        ],
      }
      return {
        name: categoryLabels[category],
        nodes: [
          start,
          first,
          second,
          report,
          verify('verify', '质量验收', {
            mode: 'judge',
            source: 'report',
            criteria: ['结论有依据并明确缺失信息', '建议和风险区分事实与推断'],
          }),
          plain('approval', 'approval', '人工审批'),
          end,
        ],
        edges: edges(
          ['start', 'facts'],
          ['start', 'risk'],
          ['facts', 'report'],
          ['risk', 'report'],
          ['report', 'verify'],
          ['verify', 'approval'],
          ['approval', 'end'],
          ['report', 'end'],
          ['verify', 'end'],
        ),
      }
    }

    case 'software':
      return {
        name: categoryLabels.software,
        nodes: [
          start,
          agent(
            'requirements',
            '需求分析',
            'analyst',
            ['requirements'],
            '提取需求、约束、验收标准。',
          ),
          agent('design', '技术设计', 'architect', ['architecture'], '提供技术方案及模块边界。', [
            'requirements',
          ]),
          agent(
            'planning',
            '任务规划',
            'analyst',
            ['requirements', 'architecture'],
            '根据设计拆解任务与依赖，明确前后端交付契约。',
            ['design'],
          ),
          agent(
            'frontend',
            '前端方案与代码建议',
            'developer',
            ['test-design'],
            '给出前端实现建议与代码片段。',
            ['planning'],
          ),
          agent(
            'backend',
            '后端方案与代码建议',
            'developer',
            ['test-design'],
            '给出后端实现建议与代码片段。',
            ['planning'],
          ),
          agent(
            'reviewer',
            '独立 Reviewer',
            'reviewer',
            ['code-review', 'test-design'],
            '独立核对前后端产物，分级列出问题和测试建议。',
            ['frontend', 'backend'],
          ),
          agent(
            'testing',
            '测试验收方案',
            'developer',
            ['test-design'],
            '根据前后端方案与审查输出关键测试、预期结果和未执行项。',
            ['frontend', 'backend', 'reviewer'],
          ),
          verify('verify', '质量验收', {
            mode: 'judge',
            criteria: [
              '产物覆盖前后端职责与接口约定',
              '审查结论有实际依据并给出可执行测试建议',
              '明确区分代码建议与已执行事实',
            ],
          }),
          plain('approval', 'approval', '人工审批'),
          end,
        ],
        edges: edges(
          ['start', 'requirements'],
          ['requirements', 'design'],
          ['design', 'planning'],
          ['planning', 'frontend'],
          ['planning', 'backend'],
          ['frontend', 'reviewer'],
          ['backend', 'reviewer'],
          ['frontend', 'verify'],
          ['backend', 'verify'],
          ['frontend', 'testing'],
          ['backend', 'testing'],
          ['reviewer', 'testing'],
          ['reviewer', 'verify'],
          ['testing', 'verify'],
          ['verify', 'approval'],
          ['approval', 'end'],
          ['frontend', 'end'],
          ['backend', 'end'],
          ['reviewer', 'end'],
          ['testing', 'end'],
          ['verify', 'end'],
        ),
      }
    case 'knowledge': {
      const summary = agent(
        'summary',
        '知识总结',
        'researcher',
        ['source-check'],
        '依据传入正文和任务要求，输出核心观点、事实、来源链接及限制。',
      )
      // 读取节点已保留原始任务、正文及实际来源；手动原文不再随根输入重复。
      summary.definition.config = agentConfigSchema.parse({
        ...agentConfigSchema.parse(summary.definition.config),
        bindings: [{ name: 'article', source: 'upstream', nodeId: 'read', path: [] }],
      })
      return {
        name: categoryLabels.knowledge,
        nodes: [
          start,
          plain('read', 'read-webpage', '读取公开网页'),
          summary,
          verify('verify', '正文产物断言', {
            mode: 'assert',
            source: 'summary',
            assertions: [{ label: '总结文本非空', path: ['text'], op: 'non_empty' }],
          }),
          end,
        ],
        edges: edges(
          ['start', 'read'],
          ['read', 'summary'],
          ['summary', 'verify'],
          ['verify', 'end'],
          ['summary', 'end'],
        ),
      }
    }
    case 'review':
      return {
        name: categoryLabels.review,
        nodes: [
          start,
          agent(
            'correctness',
            '正确性审查',
            'reviewer',
            ['code-review'],
            '独立检查用户输入的代码或 diff，列出正确性与测试问题。',
          ),
          agent(
            'security',
            '安全审查',
            'reviewer',
            ['code-review'],
            '独立检查用户输入的代码或 diff，列出安全和边界问题。',
          ),
          agent(
            'report',
            '汇总审查报告',
            'analyst',
            ['requirements'],
            '去重两份审查意见，输出严重度、位置、依据和建议。',
            ['correctness', 'security'],
          ),
          verify('verify', '审查报告验收', {
            mode: 'judge',
            criteria: [
              '报告对问题分级，引用代码位置或证据并提出修复建议',
              '不编造未提供的代码或声称运行了测试',
            ],
          }),
          end,
        ],
        edges: edges(
          ['start', 'correctness'],
          ['start', 'security'],
          ['correctness', 'report'],
          ['security', 'report'],
          ['start', 'verify'],
          ['report', 'verify'],
          ['verify', 'end'],
          ['report', 'end'],
        ),
      }
    case 'content':
      return {
        name: categoryLabels.content,
        nodes: [
          start,
          agent('outline', '内容提纲', 'analyst', ['requirements'], '识别目标受众，输出提纲。'),
          agent('draft', '内容撰写', 'writer', ['content-edit'], '按提纲和目标受众撰写内容。', [
            'outline',
          ]),
          agent(
            'reviewer',
            '独立编辑审查',
            'reviewer',
            ['content-edit', 'source-check'],
            '审查文本结构、准确性和语言，列出有证据的问题。',
            ['draft'],
          ),
          verify('verify', '内容验收', {
            mode: 'judge',
            criteria: [
              '正文与受众及主题一致，结构完整',
              '审查指出的事实或表达缺口清晰，不编造证据',
            ],
          }),
          end,
        ],
        edges: edges(
          ['start', 'outline'],
          ['outline', 'draft'],
          ['draft', 'reviewer'],
          ['draft', 'verify'],
          ['reviewer', 'verify'],
          ['draft', 'end'],
          ['reviewer', 'end'],
          ['verify', 'end'],
        ),
      }
  }
}
