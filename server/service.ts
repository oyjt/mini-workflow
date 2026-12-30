import { ExecutorFailure } from '../src/executor.ts'
import { agentConfigSchema, requiresManualArticle, verifyConfigSchema } from '../studio/agent.ts'
import type { WorkflowEngine } from '../src/engine.ts'
import type { StudioStore } from './storage.ts'
import { StudioError } from './storage.ts'
import type { JsonValue, ReconciliationDecision, WorkflowRun } from '../src/types.ts'
import { z } from 'zod'
import { isRunTerminal } from '../src/state.ts'
import { type ParsedDocument, validateDocument } from '../studio/document.ts'
import { createRework } from './rework.ts'
import { isManualArticleInput } from '../studio/web-input.ts'
import { hasAttachments } from '../studio/tool-input.ts'
import { runUsage } from '../studio/run-usage.ts'

/** 服务只协调入口与生命周期，所有运行迁移经过 Core。 */
export class StudioService {
  readonly store: StudioStore
  readonly engine: WorkflowEngine
  private readonly active = new Map<string, Promise<WorkflowRun>>()
  private readonly aiConfigured: boolean
  constructor(store: StudioStore, engine: WorkflowEngine, aiConfigured = false) {
    this.aiConfigured = aiConfigured
    this.store = store
    this.engine = engine
  }
  read(id: string): WorkflowRun {
    try {
      return this.engine.getRun(id)
    } catch {
      throw new StudioError('运行不存在', 404)
    }
  }
  start(workflowId: string, version: number, input: JsonValue): WorkflowRun {
    const doc = this.store.getDocument(workflowId)
    if (doc.version !== version) throw new StudioError('模板版本已变化，请重新加载', 409)
    return this.startSnapshot(doc, input)
  }
  /** 内置模板和 AI 草稿直接冻结运行，不污染用户保存的工作流。 */
  startSnapshot(document: ParsedDocument, input: JsonValue, articleFallback = false): WorkflowRun {
    const doc = validateDocument(document)
    if (
      !articleFallback &&
      (isManualArticleInput(input) || doc.definition.nodes.some(requiresManualArticle))
    )
      throw new StudioError(
        '手动原文仅可在网页读取失败的运行详情补录；请先从首页网页分析输入公开网址。',
      )
    if (hasAttachments(input)) throw new StudioError('文本附件输入已停用，请使用任务描述')
    if (
      doc.definition.nodes.some(
        (n) =>
          n.executor === 'agent' && agentConfigSchema.parse(n.config).tools.includes('readFile'),
      )
    )
      throw new StudioError('文本附件工具已停用，请编辑节点取消旧权限后创建新运行')
    if (
      doc.definition.nodes.some(
        (n) =>
          n.executor === 'demo-agent' ||
          (n.executor === 'task' &&
            typeof n.config === 'object' &&
            n.config !== null &&
            'failAttempts' in n.config &&
            n.config.failAttempts !== 0),
      )
    )
      throw new StudioError('旧演示节点或模拟失败任务已停用，请编辑替换后再运行')
    if (
      !this.aiConfigured &&
      doc.definition.nodes.some(
        (n) =>
          n.executor === 'agent' ||
          (n.executor === 'verify' && verifyConfigSchema.parse(n.config).mode === 'judge'),
      )
    )
      throw new ExecutorFailure('请先配置 AI 模型再运行 Agent 或 Judge 工作流', {
        code: 'model_configuration',
      })
    const id = this.engine.createRun(doc.definition, input, z.json().parse(doc))
    return this.launch(id)
  }
  deleteRuns(ids: string[]): number {
    return this.store.deleteRuns(ids, (id) => {
      if (this.active.has(id)) throw new StudioError('运行尚未结束收尾，请稍后重试', 409)
    })
  }
  /** 只读关联记录预览；真正删除仍由原事务重新检查全部条件。 */
  lineage(id: string, includeUsage = false) {
    const run = this.read(id)
    const root = run.rework?.rootId ?? run.id
    return this.store.lineageRows(root).map((item) => ({
      id: item.id,
      status: item.status,
      round: item.round,
      target: item.target,
      allowed: isRunTerminal(item.status) && !this.active.has(item.id) && !item.uncertain,
      ...(includeUsage ? { usage: runUsage(this.read(item.id)) } : {}),
    }))
  }
  runSummaryPage(query: Parameters<StudioStore['runSummaryPage']>[0]) {
    const result = this.store.runSummaryPage(query)
    return {
      ...result,
      items: result.items.map((item) => ({
        ...item,
        canDelete: item.canDelete && !this.active.has(item.id),
      })),
    }
  }
  latestRunSummaries() {
    return this.store
      .latestRunSummaries()
      .map((item) => ({ ...item, canDelete: item.canDelete && !this.active.has(item.id) }))
  }
  deletePreview(ids: string[]) {
    const records = [
      ...new Map(ids.flatMap((id) => this.lineage(id)).map((item) => [item.id, item])).values(),
    ]
    return { records, allowed: records.every((item) => item.allowed) && records.length <= 1000 }
  }
  reworkPreview(id: string, target: string) {
    try {
      const run = createRework(
        this.store,
        this.read(id),
        target,
        '预览',
        false,
        3,
        this.aiConfigured,
        true,
      )
      const reused = run.rework?.reused ?? []
      return {
        allowed: true,
        reason: null,
        round: run.rework?.round ?? 0,
        reused,
        rerun: Object.keys(run.nodes).filter((key) => !reused.includes(key)),
      }
    } catch (error) {
      return {
        allowed: false,
        reason: error instanceof StudioError ? error.message : '当前节点不能安全返工',
        round: 0,
        reused: [],
        rerun: [],
      }
    }
  }
  /** 一次明确核实决定只在当前安全边界生效；有未处理事项则保持等待。 */
  reconcile(
    id: string,
    nodeId: string,
    decision: ReconciliationDecision,
    continueRun: boolean,
  ): WorkflowRun {
    if (this.active.has(id)) throw new StudioError('执行仍在收尾，请稍后重试。', 409)
    const pending = this.read(id).nodes[nodeId]?.status === 'uncertain'
    const run = this.engine.reconcile(id, nodeId, decision)
    // 已处理的重复请求只返回快照，绝不重新启动；主动暂停、取消或现有审批均不自动跨过。
    if (
      pending &&
      continueRun &&
      run.status === 'paused' &&
      !run.pauseRequested &&
      !run.cancelRequested &&
      !Object.values(run.nodes).some((node) =>
        ['uncertain', 'waiting_approval', 'running'].includes(node.status),
      )
    )
      return this.launch(id, true)
    return run
  }
  launch(id: string, resume = false): WorkflowRun {
    const run = this.read(id)
    if (this.active.has(id) || isRunTerminal(run.status) || run.status === 'uncertain') return run
    const task = resume ? this.engine.resume(id) : this.engine.execute(id)
    this.active.set(id, task)
    void task
      .then((run) => this.autoRework(run))
      .catch((e) =>
        console.error('运行异常，请重启后恢复：', e instanceof Error ? e.message : '未知错误'),
      )
      .finally(() => this.active.delete(id))
    return this.read(id)
  }
  rework(
    parentId: string,
    target: string,
    feedback: string,
    automatic = false,
    maxRounds = 3,
  ): WorkflowRun {
    const child = createRework(
      this.store,
      this.read(parentId),
      target,
      feedback,
      automatic,
      maxRounds,
      this.aiConfigured,
    )
    return this.launch(child.id)
  }
  private autoRework(run: WorkflowRun) {
    if (
      run.status !== 'failed' ||
      run.cancelRequested ||
      Object.values(run.nodes).some(
        (n) => n.status === 'failed' && n.failure?.code !== 'acceptance_failed',
      )
    )
      return
    // 仅真实验收不通过触发已由用户配置的返工；协议错误、模型错误、未知副作用均不会自动触发。
    for (const node of run.definition.nodes) {
      if (node.executor !== 'verify' || run.nodes[node.id]?.failure?.code !== 'acceptance_failed')
        continue
      const policy = verifyConfigSchema.safeParse(node.config).data?.rework
      if (
        !policy ||
        (run.rework?.round ?? 0) >= policy.maxRounds ||
        this.store.findReworkChildId(run.id)
      )
        continue
      const detail = run.nodes[node.id]?.failure?.detail
      if (
        detail &&
        typeof detail === 'object' &&
        !Array.isArray(detail) &&
        (detail.failureKind === 'missing_evidence' || detail.failureKind === 'invalid_evidence')
      )
        continue
      const report = z
        .object({
          checks: z.array(
            z.object({
              criterion: z.string(),
              passed: z.boolean(),
              reason: z.string(),
              evidence: z.string(),
            }),
          ),
        })
        .safeParse(detail).data
      // 反馈只保留实际不通过项和必要证据，不把整份报告/上游长文复制进 Writer。
      const failures = report?.checks
        .filter((c) => !c.passed)
        .map(
          (c) =>
            c.criterion +
            '：' +
            c.reason +
            (c.evidence ? '（证据：' + c.evidence.slice(0, 300) + '）' : ''),
        )
      const feedback =
        '验收未通过，请根据实际失败项改进：' +
        (failures?.join('\n') || '请核对原始验收标准').slice(0, 3800)
      try {
        this.rework(run.id, policy.target, feedback, true, policy.maxRounds)
      } catch (error) {
        console.error('自动返工安全边界拒绝：', error instanceof Error ? error.message : '未知错误')
      }
      break
    }
  }
  /** 重启只恢复确定可继续的任务，不跳过人工核实或自动重放未知副作用。 */
  recover() {
    for (const id of this.engine.interruptedIds()) this.engine.recover(id)
    for (const run of this.store.list()) {
      if (run.status === 'pending') this.launch(run.id)
      if (run.status === 'failed') this.autoRework(run)
      // 对崩溃自动标记为 paused 的运行保留人工恢复按钮，明确暂停边界。
    }
  }
}
