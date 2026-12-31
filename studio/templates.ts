import { z } from 'zod'
import type { EdgeDefinition, NodeDefinition } from '../src/types.ts'
import { defaultNode, type NodeMeta } from './document.ts'
import {
  agentConfigSchema,
  type ActiveAgentTool,
  type VerifyConfig,
  type roles,
  type skills,
} from './agent.ts'
import { isManualArticleInput } from './web-input.ts'
import { hasAttachments } from './tool-input.ts'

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

function taskText(input: unknown): string {
  return typeof input === 'string'
    ? input
    : input &&
        typeof input === 'object' &&
        !Array.isArray(input) &&
        'task' in input &&
        typeof input.task === 'string'
      ? input.task
      : ''
}

/** 自动推荐不得覆盖用户明确拒绝联网/搜索的要求；不解释任意自然语言作为授权。 */
export function deniesNetwork(input: unknown): boolean {
  return (
    isManualArticleInput(input) ||
    /(?:不准|不许|禁止|不要|无需|不需要|不必|不|勿|别)(?:进行|使用)?(?:联网|上网|搜索|检索|访问网络|读取网页)|只依据材料|仅依据材料|offline|no web|no search|without search|(?:do not|don't|never)\s+(?:search|browse|go online)/i.test(
      taskText(input),
    )
  )
}

/** 依据用户明确任务推荐有限工具，不通过模型自报权限；定性润色默认离线。 */
export function taskTools(input: unknown, remote = true): ActiveAgentTool[] {
  const text = taskText(input)
  const noNetwork = deniesNetwork(input)
  const explicitSearch =
    /联网|搜索|检索|查找资料|最新|实时|今日|近期|核实事实|search|research/i.test(text)
  const pure =
    /润色|校对|格式转换|格式化|翻译|改写|虚构|小说|创意故事|polish|proofread|translate|fictional/i.test(
      text,
    ) && !explicitSearch
  const tools: ActiveAgentTool[] = []
  const privateInput = hasAttachments(input) || /附件|文件内容|读取文件|CSV|attachment/i.test(text)
  if (
    !pure &&
    !noNetwork &&
    !privateInput &&
    (/https?:\/\//i.test(text) ||
      /读取公开网页|读取网页|网页正文|read webpage/i.test(text) ||
      (typeof input === 'object' && input !== null && 'url' in input))
  )
    tools.push(remote ? 'webFetch' : 'readWebpage')
  else if (
    !pure &&
    !noNetwork &&
    !privateInput &&
    (explicitSearch ||
      /公众号|企业动态|产品发布|新闻|汽车|事实性|技术文档|公司介绍|价格|销量|market|news/i.test(
        text,
      ))
  )
    tools.push('webSearch', remote ? 'webFetch' : 'readWebpage')
  if (/计算|百分比|求和|平均值|数值|calculate|percentage|average/i.test(text))
    tools.push('calculator')
  return tools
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
    /内容生产|内容创作|写文章|公众号|文案|撰写|营销内容|copywriting|content writing/i.test(prompt)
  )
    return 'content'
  if (
    !taskTools(prompt).some((t) => t === 'webSearch' || t === 'webFetch' || t === 'readWebpage') &&
    /润色|校对|格式转换|格式化|翻译|改写|虚构|小说|不联网|禁止联网|不搜索|offline|no web|polish|proofread|translate/i.test(
      prompt,
    )
  )
    return 'custom'
  if (/网页分析|网页阅读|网页正文|文章总结|公开文章|https?:\/\//i.test(prompt)) return 'knowledge'
  if (/知识收集|知识整理|知识检索|研究|调研|research/i.test(prompt)) return 'research'
  if (/开发|编程|实现功能|build an app|implement/i.test(prompt)) return 'software'
  if (taskTools(prompt).includes('webSearch')) return 'research'
  return 'custom'
}

type TemplateNode = { definition: NodeDefinition; meta: NodeMeta }
interface WorkflowTemplate {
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
  task?: unknown,
  remote = true,
): WorkflowTemplate {
  const start = plain('start', 'start', '开始'),
    end = plain('end', 'end', '结束')
  const requested = taskTools(task, remote)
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
          ? searchEnabled || requested.includes('webSearch') || requested.includes('webFetch')
            ? '围绕主题使用 Tavily 搜索公开来源；逐项提炼检索实际返回的依据、出处和缺口；未获得真实检索证据时明确说明未验证，不捏造来源。'
            : '逐项分析用户提供的材料、原文依据和缺口。当前没有通用搜索工具，明确未执行联网检索，不得编造搜索结果。'
          : '核对输入的需求、约束、架构选项及可行性。',
      )
      const researchTools = [...requested]
      if (
        research &&
        searchEnabled &&
        !researchTools.length &&
        !deniesNetwork(task) &&
        !/润色|格式转换/i.test(taskText(task))
      )
        researchTools.push('webSearch', 'webFetch')
      if (researchTools.length)
        first.definition.config = agentConfigSchema.parse({
          ...agentConfigSchema.parse(first.definition.config),
          tools: [...new Set(researchTools)],
          prompt:
            first.definition.config &&
            typeof first.definition.config === 'object' &&
            'prompt' in first.definition.config
              ? String(first.definition.config.prompt) +
                '\n使用已授权工具，输出真实来源、标题、发布日期（未知则明确）、获取时间、事实摘要，标明未核验/冲突；不能将搜索摘要视为已核实原文。'
              : '',
        })
      const needsEvidence =
        requested.includes('webSearch') ||
        requested.includes('readWebpage') ||
        requested.includes('webFetch')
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
        ...(needsEvidence
          ? {
              bindings: [
                ...agentConfigSchema.parse(report.definition.config).bindings,
                { name: 'evidence', source: 'upstream', nodeId: 'facts', path: ['evidence'] },
              ],
              prompt:
                agentConfigSchema.parse(report.definition.config).prompt +
                '\n仅引用真实证据列表 URL，明确未核验与冲突；远程摘录不等于独立核验原文全文。',
            }
          : {}),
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
            rework: { target: 'report', maxRounds: 2 },
            ...(needsEvidence ? { evidenceSource: 'facts' } : {}),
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
          ...(needsEvidence ? ([['facts', 'verify']] as [string, string][]) : []),
          ['verify', 'approval'],
          ['approval', 'end'],
          ['report', 'end'],
          ['verify', 'end'],
        ),
      }
    }

    case 'software': {
      const requirements = agent(
        'requirements',
        '需求分析',
        'analyst',
        ['requirements'],
        '交付需求清单、范围、约束、验收标准及未确认问题。若明确授权工具，依据实际资料分析，标注来源与不确定性。',
      )
      if (requested.length)
        requirements.definition.config = agentConfigSchema.parse({
          ...agentConfigSchema.parse(requirements.definition.config),
          tools: requested,
        })
      const needsEvidence =
        requested.includes('webSearch') ||
        requested.includes('readWebpage') ||
        requested.includes('webFetch')
      const testing = agent(
        'testing',
        '测试验收方案',
        'developer',
        ['test-design'],
        '交付整合实施计划及测试验收方案：汇总前后端契约、审查意见、待修改项、关键测试、预期结果和未执行项；明确没有真实写入或执行测试。',
        ['frontend', 'backend', 'reviewer'],
      )
      if (needsEvidence) {
        const cfg = agentConfigSchema.parse(testing.definition.config)
        testing.definition.config = agentConfigSchema.parse({
          ...cfg,
          bindings: [
            ...cfg.bindings,
            { name: 'evidence', source: 'upstream', nodeId: 'requirements', path: ['evidence'] },
          ],
          prompt: cfg.prompt + '\n引用实际已获取的公开技术资料、明确不确定性，不引用未核验为事实。',
        })
      }
      return {
        name: categoryLabels.software,
        nodes: [
          start,
          requirements,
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
          testing,
          verify('verify', '质量验收', {
            mode: 'judge',
            rework: { target: 'testing', maxRounds: 2 },
            ...(needsEvidence ? { source: 'testing', evidenceSource: 'requirements' } : {}),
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
          ...(needsEvidence
            ? ([
                ['requirements', 'testing'],
                ['requirements', 'verify'],
              ] as [string, string][])
            : []),
          ['verify', 'approval'],
          ['approval', 'end'],
          ['frontend', 'end'],
          ['backend', 'end'],
          ['reviewer', 'end'],
          ['testing', 'end'],
          ['verify', 'end'],
        ),
      }
    }
    case 'knowledge': {
      if (
        remote &&
        !isManualArticleInput(task) &&
        !hasAttachments(task) &&
        !deniesNetwork(task) &&
        !/附件|文件内容|读取文件|CSV|attachment/i.test(taskText(task))
      ) {
        const read = agent(
          'read',
          '远程网页提取',
          'researcher',
          ['source-check'],
          '只提取用户任务指定公开网页的实际内容。不可编造原文、来源或全文；摘录仅作归属明确的证据。',
        )
        read.definition.config = agentConfigSchema.parse({
          ...agentConfigSchema.parse(read.definition.config),
          tools: ['webFetch'],
        })
        const summary = agent(
          'summary',
          '知识总结',
          'researcher',
          ['source-check'],
          '根据实际远程摘录总结；保留来源 URL，明确并非独立核验全文，不支持的细节不要补写。',
          ['read'],
        )
        summary.definition.config = agentConfigSchema.parse({
          ...agentConfigSchema.parse(summary.definition.config),
          bindings: [
            ...agentConfigSchema.parse(summary.definition.config).bindings,
            { name: 'evidence', source: 'upstream', nodeId: 'read', path: ['evidence'] },
          ],
        })
        return {
          name: categoryLabels.knowledge,
          nodes: [
            start,
            read,
            summary,
            verify('verify', '事实与来源验收', {
              mode: 'judge',
              source: 'summary',
              evidenceSource: 'read',
              criteria: ['摘要忠实于实际摘录并明确其局限与来源'],
              rework: { target: 'summary', maxRounds: 2 },
            }),
            end,
          ],
          edges: edges(
            ['start', 'read'],
            ['read', 'summary'],
            ['read', 'verify'],
            ['summary', 'verify'],
            ['verify', 'end'],
            ['summary', 'end'],
          ),
        }
      }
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
      const localRead = plain('read', 'read-webpage', '读取公开网页')
      if (remote || deniesNetwork(task)) localRead.definition.config = { manualOnly: true }
      return {
        name: categoryLabels.knowledge,
        nodes: [
          start,
          localRead,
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
      const material = requested.length
        ? agent(
            'materials',
            '收集审查材料',
            'researcher',
            ['source-check'],
            '分析用户在任务中粘贴的代码或公开依据，保留代码位置、必要原文及出处。不执行代码。',
          )
        : undefined
      if (material)
        material.definition.config = agentConfigSchema.parse({
          ...agentConfigSchema.parse(material.definition.config),
          tools: requested,
        })
      const correctness = agent(
        'correctness',
        '正确性审查',
        'reviewer',
        ['code-review'],
        '独立检查用户输入的代码或 diff，列出正确性与测试问题。',
        material ? ['materials'] : [],
      )
      const security = agent(
        'security',
        '安全审查',
        'reviewer',
        ['code-review'],
        '独立检查用户输入的代码或 diff，列出安全和边界问题。',
        material ? ['materials'] : [],
      )
      const report = agent(
        'report',
        '汇总审查报告',
        'analyst',
        ['requirements'],
        '去重两份审查意见，逐条输出严重度、定位、实际代码依据和可执行修复建议。无缺陷时明确说明未发现问题，不编造问题；不声称执行过测试。',
        ['correctness', 'security', ...(material ? ['materials'] : [])],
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
          ...(material ? [material] : []),
          correctness,
          security,
          report,
          verify('verify', '审查报告验收', {
            mode: 'judge',
            source: 'report',
            rework: { target: 'report', maxRounds: 2 },
            criteria: [
              '报告对真实问题分级并关联定位、证据和修复建议；无缺陷时明确说明',
              '不编造未提供的代码或声称运行了测试',
            ],
          }),
          end,
        ],
        edges: edges(
          ...(material
            ? ([
                ['start', 'materials'],
                ['materials', 'correctness'],
                ['materials', 'security'],
                ['materials', 'report'],
              ] as [string, string][])
            : ([
                ['start', 'correctness'],
                ['start', 'security'],
              ] as [string, string][])),
          ['correctness', 'report'],
          ['security', 'report'],
          ['report', 'verify'],
          ['verify', 'end'],
          ['report', 'end'],
        ),
      }
    }
    case 'content': {
      const factTools = [...requested]
      const needsEvidence =
        factTools.includes('webSearch') ||
        factTools.includes('readWebpage') ||
        factTools.includes('webFetch')
      const facts = factTools.length
        ? agent(
            'facts',
            '事实与材料研究',
            'researcher',
            ['source-check'],
            '仅使用本节点明确授权工具收集实际材料。逐条整理可追溯的 URL、标题、发布日期（未知则明确）、获取时间、事实摘要与引用。搜索结果为未核验线索，不是已核实原文；只有 status 为 verified 或 extracted 的条目才是实际读取的摘录，unverified 仅为搜索线索，不得称为摘录或原文；标记冲突和缺口，禁止编造实时数据。若没有证据，请要求用户补充资料。',
          )
        : undefined
      if (facts)
        facts.definition.config = agentConfigSchema.parse({
          ...agentConfigSchema.parse(facts.definition.config),
          tools: factTools,
        })
      const includeFacts = (node: TemplateNode) => {
        if (!facts) return node
        const cfg = agentConfigSchema.parse(node.definition.config)
        node.definition.config = agentConfigSchema.parse({
          ...cfg,
          bindings: [
            ...cfg.bindings,
            { name: 'facts', source: 'upstream', nodeId: 'facts', path: ['text'] },
            { name: 'evidence', source: 'upstream', nodeId: 'facts', path: ['evidence'] },
          ],
          prompt:
            cfg.prompt +
            (needsEvidence
              ? '\n只引用实际事实来源；远程摘录只能支持其明确记载的事实，不等于核验全文。将未经核验和冲突明确标注，无实际依据不得当作事实。最终稿必须注明所用来源 URL；只有 evidence 中 status 为 verified 或 extracted 的来源可列入来源 URL，status 为 unverified 的搜索线索不得作为来源引用。已读取摘录中出现但未读取的延伸链接仅可独立一行标注“延伸阅读（未实际读取）：[链接](URL)”，不得作为事实来源。'
              : '\n依据材料与实际工具结果，不虚构事实或来源。'),
        })
        return node
      }
      return {
        name: categoryLabels.content,
        nodes: [
          start,
          ...(facts ? [facts] : []),
          agent('outline', '内容提纲', 'analyst', ['requirements'], '识别目标受众，输出提纲。'),
          includeFacts(
            agent('draft', '内容撰写', 'writer', ['content-edit'], '按提纲和目标受众撰写内容。', [
              'outline',
            ]),
          ),
          includeFacts(
            agent(
              'reviewer',
              '独立编辑审查',
              'reviewer',
              ['content-edit', 'source-check'],
              '审查文本结构、准确性和语言，列出有证据的问题。',
              ['draft'],
            ),
          ),
          includeFacts(
            agent(
              'revision',
              '修订与润色',
              'writer',
              ['content-edit', 'source-check'],
              '修订与润色：依据原始任务、初稿和独立 Reviewer 的实际意见逐项修正，交付完整最终稿；保留正确事实，无法核实的内容明确标注，不只复述审稿意见。',
              ['draft', 'reviewer'],
            ),
          ),
          verify('verify', '内容验收', {
            source: 'revision',
            mode: 'judge',
            rework: { target: 'revision', maxRounds: 2 },
            ...(needsEvidence ? { evidenceSource: 'facts' } : {}),
            criteria: [
              '最终稿与受众及主题一致，结构完整，可直接交付',
              '最终稿明确处理事实及表达缺口，不编造证据',
              ...(needsEvidence
                ? ['文章引用实际提供的来源，明确未核验与冲突信息，不将检索摘要伪装为已查证原文']
                : []),
            ],
          }),
          end,
        ],
        edges: edges(
          ...(facts
            ? ([
                ['start', 'facts'],
                ['facts', 'outline'],
                ['facts', 'draft'],
                ['facts', 'reviewer'],
                ['facts', 'revision'],
                ...(needsEvidence ? [['facts', 'verify']] : []),
              ] as [string, string][])
            : ([['start', 'outline']] as [string, string][])),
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
}
