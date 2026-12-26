import { verifyConfigSchema } from '../studio/agent.ts'
import type { WorkflowEngine } from '../src/engine.ts'
import type { StudioStore } from './storage.ts'
import { StudioError } from './storage.ts'
import type { JsonValue, WorkflowRun } from '../src/types.ts'
import { z } from 'zod'
import { isRunTerminal } from '../src/state.ts'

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
    if (doc.version !== version) throw new StudioError('模板版本已变化，请重新加载', 409)
    if (
      !this.aiConfigured &&
      doc.definition.nodes.some(
        (n) =>
          n.executor === 'agent' ||
          (n.executor === 'verify' && verifyConfigSchema.parse(n.config).mode === 'judge'),
      )
    )
      throw new StudioError('请先配置 AI 模型再运行 Agent 或 Judge 工作流')
    const id = this.engine.createRun(doc.definition, input, z.json().parse(doc))
    return this.launch(id)
  }
  launch(id: string, resume = false): WorkflowRun {
    const run = this.read(id)
    if (this.active.has(id) || isRunTerminal(run.status) || run.status === 'uncertain') return run
    const task = resume ? this.engine.resume(id) : this.engine.execute(id)
    this.active.set(id, task)
    void task
      .catch((e) =>
        console.error('运行异常，请重启后恢复：', e instanceof Error ? e.message : '未知错误'),
      )
      .finally(() => this.active.delete(id))
    return this.read(id)
  }
  /** 重启只恢复确定可继续的任务，不跳过人工核实或自动重放未知副作用。 */
  recover() {
    for (const id of this.engine.interruptedIds()) this.engine.recover(id)
    for (const run of this.store.list()) {
      if (run.status === 'pending') this.launch(run.id)
      // 对崩溃自动标记为 paused 的运行保留人工恢复按钮，明确暂停边界。
    }
  }
}
