import { isDeepStrictEqual } from 'node:util'
import type { WorkflowRun } from '../types.ts'

/** 同步原子变更入口。Phase 4 SQLite 实现相同契约，调度器不依赖底层存储。 */
export interface RunStore {
  create(run: WorkflowRun): void
  read(id: string): WorkflowRun
  update(id: string, mutate: (run: WorkflowRun) => void): WorkflowRun
}

export class MemoryStore implements RunStore {
  private readonly runs = new Map<string, WorkflowRun>()

  create(run: WorkflowRun): void {
    if (this.runs.has(run.id)) throw Error('运行 ID 已存在')
    this.runs.set(run.id, structuredClone(run))
  }

  read(id: string): WorkflowRun {
    const run = this.runs.get(id)
    if (!run) throw Error('运行不存在：' + id)
    return structuredClone(run)
  }

  update(id: string, mutate: (run: WorkflowRun) => void): WorkflowRun {
    const run = this.read(id)
    mutate(run)
    if (isDeepStrictEqual(run, this.runs.get(id))) return run
    run.updatedAt = Date.now()
    this.runs.set(id, structuredClone(run))
    return structuredClone(run)
  }
}
