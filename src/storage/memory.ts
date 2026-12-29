import { isDeepStrictEqual } from 'node:util'
import type { WorkflowEvent, WorkflowRun } from '../types.ts'
import { deriveEvents } from './events.ts'
import { assertRunMutation } from './mutation-guard.ts'

/** 同步原子变更入口。SQLite 与内存实现同一契约，调度器不依赖底层存储。 */
export interface RunStore {
  create(run: WorkflowRun): void
  read(id: string): WorkflowRun
  update(id: string, mutate: (run: WorkflowRun) => void): WorkflowRun
  events(id: string): WorkflowEvent[]
  /** 仅真正重启后捕获的中断运行可恢复（非持久化存储无需实现）。 */
  recoverInterrupted?(id: string, mutate: (run: WorkflowRun) => void): WorkflowRun
  interruptedIds?(): string[]
}

export class MemoryStore implements RunStore {
  private readonly runs = new Map<string, WorkflowRun>()
  private readonly log: WorkflowEvent[] = []
  private eventId = 0

  create(run: WorkflowRun): void {
    if (this.runs.has(run.id)) throw Error('运行 ID 已存在')
    const copy = structuredClone(run)
    this.runs.set(run.id, copy)
    this.record(undefined, copy)
  }

  read(id: string): WorkflowRun {
    const run = this.runs.get(id)
    if (!run) throw Error('运行不存在：' + id)
    return structuredClone(run)
  }

  update(id: string, mutate: (run: WorkflowRun) => void): WorkflowRun {
    const run = this.read(id)
    const previous = this.runs.get(id)!
    mutate(run)
    if (isDeepStrictEqual(run, previous)) return run
    assertRunMutation(previous, run)
    run.updatedAt = Date.now()
    const copy = structuredClone(run)
    this.runs.set(id, copy)
    this.record(previous, copy)
    return structuredClone(run)
  }

  events(id: string): WorkflowEvent[] {
    this.read(id)
    return structuredClone(this.log.filter((e) => e.runId === id))
  }

  private record(before: WorkflowRun | undefined, after: WorkflowRun) {
    for (const event of deriveEvents(before, after)) this.log.push({ id: ++this.eventId, ...event })
  }
}
