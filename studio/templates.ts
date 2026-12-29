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
  if (/网页分析|网页阅读|网页正文|文章总结|公开文章|https?:\/\//i.test(prompt)) return 'knowledge'
  if (
    /内容生产|内容创作|写文章|公众号|文案|撰写|营销内容|copywriting|content writing/i.test(prompt)
  )
    return 'content'
  if (/知识收集|知识整理|知识检索|研究|调研|research/i.test(prompt)) return 'research'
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
            ? '围绕主题使用模型原生搜索公开来源；逐项提炼检索实际返回的依据、出处和缺口；未获得真实检索证据时明确说明未验证，不捏造来源。'
            : '逐项分析用户提供的材料、原文依据和缺口。当前没有通用搜索工具，明确未执行联网检索，不得编造搜索结果。'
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
        research
          ? '独立分析已给材料中的反证、可信度、限制和待核实问题；没有证据就明确记录缺口，不得虚构实测或联网。'
          : '对照可行性、维护、性能、安全及成本假设，分析风险和验证方法；不编造报价或基准测试。',
      )
      const report = agent(
        'report',
        research ? '综合研究报告' : '技术评估报告',
        'analyst',
        ['requirements', 'source-check'],
        research
          ? '综合两个视角，交付证据导向报告：逐条列出真实依据及出处、反证、限制、待核实事项；明确没有实际检索证据时不能声称联网事实。'
          : '交付技术方案对比表、对照维度、风险、成本假设、最终选型结论与适用条件；区分已知事实和未验证估算。',
        ['facts', 'risk'],
      )
      report.definition.config = {
        ...agentConfigSchema.parse(report.definition.config),
        outputFields: [
          { name: 'summary', description: '综合结论' },
          {
            name: 'evidence',
            description: research
              ? '实际依据、出处、反证及限制；无证据如实说明'
              : '对照维度、风险与成本假设；不虚构实测',
          },
          {
            name: 'recommendation',
            description: research
              ? '待核实事项、证据缺口和下一步'
              : '选型结论、取舍、适用条件和验证步骤',
          },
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
            criteria: research
              ? [
                  '结论有真实依据，明确无检索证据的限制，不虚构出处',
                  '区分事实、推断与反证，列出待核实事项',
                ]
              : [
                  '比较维度明确，风险与成本假设可追溯',
                  '选型结论包含依据、取舍与适用条件，不虚构实测',
                ],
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
            '交付需求清单、范围、约束、验收标准及未确认问题。',
          ),
          agent(
            'design',
            '技术设计',
            'architect',
            ['architecture'],
            '提供满足需求的技术方案、模块边界、数据模型及前后端接口契约。',
            ['requirements'],
          ),
          agent(
            'planning',
            '任务规划',
            'analyst',
            ['requirements', 'architecture'],
            '根据设计拆解任务与依赖、验收标准，明确前后端接口契约、实现顺序及交付计划。',
            ['design'],
          ),
          agent(
            'frontend',
            '前端方案与代码建议',
            'developer',
            ['test-design'],
            '按任务计划及接口契约给出前端实现建议与代码片段；说明未执行项，不声称写入仓库。',
            ['planning'],
          ),
          agent(
            'backend',
            '后端方案与代码建议',
            'developer',
            ['test-design'],
            '按任务计划及接口契约给出后端实现建议与代码片段；说明未执行项，不声称写入仓库。',
            ['planning'],
          ),
          agent(
            'reviewer',
            '独立 Reviewer',
            'reviewer',
            ['code-review', 'test-design'],
            '独立对照前后端接口契约，分级列出问题、依据、影响及修复与测试建议。',
            ['frontend', 'backend'],
          ),
          agent(
            'testing',
            '测试验收方案',
            'developer',
            ['test-design'],
            '交付整合实施计划及测试验收方案：汇总前后端契约、审查意见、待修改项、关键测试、预期结果和未执行项；明确没有真实写入或执行测试。',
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
        '仅依据传入正文和任务要求总结核心观点、事实和来源。若 provider=manual，标明用户提供原文、未独立联网验证；truncated=true 必须说明正文已截断、不代表全文，不能补写缺失事实。没有实际正文不生成网页总结。',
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
    case 'review': {
      const report = agent(
        'report',
        '汇总审查报告',
        'analyst',
        ['requirements'],
        '去重两份审查意见，逐条输出严重度、定位、实际代码依据和可执行修复建议。无缺陷时明确说明未发现问题，不编造问题；不声称执行过测试。',
        ['correctness', 'security'],
      )
      report.definition.config = agentConfigSchema.parse({
        ...agentConfigSchema.parse(report.definition.config),
        outputFields: [
          { name: 'severity', description: '按问题编号分级；无发现明确说明' },
          { name: 'location', description: '实际代码文件、函数或行号；未知如实说明' },
          { name: 'evidence', description: '与编号对应的真实代码或输入证据、影响' },
          {
            name: 'recommendation',
            description: '与编号对应的可执行修复和测试建议；无缺陷可给出验证建议',
          },
        ],
      })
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
          report,
          verify('verify', '审查报告验收', {
            mode: 'judge',
            source: 'report',
            criteria: [
              '报告对真实问题分级并关联定位、证据和修复建议；无缺陷时明确说明',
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
          ['report', 'verify'],
          ['verify', 'end'],
          ['report', 'end'],
        ),
      }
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
          agent(
            'revision',
            '修订与润色',
            'writer',
            ['content-edit', 'source-check'],
            '修订与润色：依据原始任务、初稿和独立 Reviewer 的实际意见逐项修正，交付完整最终稿；保留正确事实，无法核实的内容明确标注，不只复述审稿意见。',
            ['draft', 'reviewer'],
          ),
          verify('verify', '内容验收', {
            source: 'revision',
            mode: 'judge',
            criteria: [
              '最终稿与受众及主题一致，结构完整，可直接交付',
              '最终稿明确处理事实及表达缺口，不编造证据',
            ],
          }),
          end,
        ],
        edges: edges(
          ['start', 'outline'],
          ['outline', 'draft'],
          ['draft', 'reviewer'],
          ['draft', 'revision'],
          ['reviewer', 'revision'],
          ['revision', 'verify'],
          ['revision', 'end'],
          ['verify', 'end'],
        ),
      }
  }
}
