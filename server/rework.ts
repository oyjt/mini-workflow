import { randomUUID } from 'node:crypto'
import { compileGraph } from '../src/graph.ts'
import { agentConfigSchema, hasNetworkTools, verifyConfigSchema } from '../studio/agent.ts'
import type { NodeRun, WorkflowRun } from '../src/types.ts'
import { StudioError, type StudioStore } from './storage.ts'

/** 新运行冻结旧图；不修改终态、尝试账本或审批，无循环 DAG。仅复用纯粹的已完成/跳过节点。 */
export function createRework(
  store: StudioStore,
  previous: WorkflowRun,
  target: string,
  feedback: string,
  automatic: boolean,
  maxRounds = 3,
  aiConfigured = true,
  previewOnly = false,
): WorkflowRun {
  if (!['failed', 'succeeded'].includes(previous.status) || previous.cancelRequested)
    throw new StudioError('仅支持已结束且未取消的运行返工')
  const existingId = store.findReworkChildId(previous.id)
  if (existingId) {
    if (previewOnly) throw new StudioError('该版本已有返工记录，请进入后续版本', 409)
    const existing = store.read(existingId)
    if (
      existing.rework?.target === target &&
      existing.rework.feedback === feedback &&
      existing.rework.automatic === automatic
    )
      return existing
    throw new StudioError('该版本已有返工记录，请进入后续版本', 409)
  }
  const round = (previous.rework?.round ?? 0) + 1
  if (round > Math.min(3, maxRounds)) throw new StudioError('已达到返工次数上限')
  const graph = compileGraph(previous.definition)
  const selected = graph.nodes.get(target)
  const manualTargets = ['agent', 'verify', 'task', 'script', 'condition']
  if (
    !selected ||
    !manualTargets.includes(selected.executor ?? '') ||
    (automatic && selected.executor !== 'agent') ||
    (selected.executor === 'agent' && hasNetworkTools(selected.config))
  )
    throw new StudioError(
      '仅支持手工重执行无网页工具 Agent、Verify 或确定性数据节点；自动返工仅支持 Agent',
    )
  if (!['succeeded', 'failed'].includes(previous.nodes[target]?.status ?? ''))
    throw new StudioError('目标节点必须已完成尝试')
  const rerun = new Set([target])
  for (const id of graph.order)
    if (graph.incoming.get(id)!.some((e) => rerun.has(e.from))) rerun.add(id)
  if (
    !aiConfigured &&
    [...rerun].some((id) => {
      const node = graph.nodes.get(id)!
      return (
        node.executor === 'agent' ||
        (node.executor === 'verify' && verifyConfigSchema.parse(node.config).mode === 'judge')
      )
    })
  )
    throw new StudioError('重新执行包含 AI 节点，请先配置模型')
  const safeExecutors = ['agent', 'verify', 'end', 'start', 'task', 'script', 'condition']
  for (const id of rerun) {
    if (previous.nodes[id]?.attemptHistory?.some((attempt) => attempt.status === 'uncertain'))
      throw new StudioError('下游存在曾不确定的执行尝试，拒绝重放：' + id)
    const node = graph.nodes.get(id)!
    if (node.kind === 'approval') continue
    if (
      !safeExecutors.includes(node.executor ?? '') ||
      (node.executor === 'agent' && hasNetworkTools(node.config)) ||
      (node.executor === 'task' &&
        typeof node.config === 'object' &&
        node.config !== null &&
        'failAttempts' in node.config &&
        node.config.failAttempts)
    )
      throw new StudioError('下游含不安全或已停用执行器：' + id)
  }
  const nodes: Record<string, NodeRun> = {},
    reused: string[] = []
  for (const id of graph.order) {
    const node = previous.nodes[id]!
    if (rerun.has(id)) {
      nodes[id] = { id, status: 'pending', attempts: 0, attemptHistory: [] }
      continue
    }
    if (!['succeeded', 'skipped'].includes(node.status) || node.approval)
      throw new StudioError('独立上游存在未成功节点或旧审批，拒绝复用：' + id)
    nodes[id] = {
      id,
      status: node.status,
      attempts: 0,
      attemptHistory: [],
      ...(node.output !== undefined ? { output: structuredClone(node.output) } : {}),
    }
    reused.push(id)
  }
  const definition = structuredClone(previous.definition)
  const def = definition.nodes.find((node) => node.id === target)!
  // 只有真实 Agent 消费反馈。Verify 或纯数据重执行保持原配置，反馈保留在 lineage 作为明确依据。
  if (def.executor === 'agent') {
    const original = previous.nodes[target]?.output ?? null
    if (JSON.stringify(original).length > 64000)
      throw new StudioError('上一版产物超过返工上下文限制')
    def.config = agentConfigSchema.parse({
      ...agentConfigSchema.parse(def.config),
      revision: { feedback, previous: original },
    })
  }
  compileGraph(definition)
  const now = Date.now()
  const run: WorkflowRun = {
    id: randomUUID(),
    status: 'pending',
    definition,
    input: structuredClone(previous.input),
    metadata: previous.metadata,
    nodes,
    maxConcurrency: previous.maxConcurrency,
    createdAt: now,
    updatedAt: now,
    rework: {
      parentId: previous.id,
      rootId: previous.rework?.rootId ?? previous.id,
      round,
      target,
      feedback,
      automatic,
      reused,
    },
  }
  if (previewOnly) return run
  store.create(run)
  return store.read(run.id)
}
