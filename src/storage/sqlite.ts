import { DatabaseSync } from 'node:sqlite'
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { NodeAttempt, NodeRun, ParsedWorkflow, WorkflowEvent, WorkflowRun } from '../types.ts'
import type { RunStore } from './memory.ts'
import { deriveEvents } from './events.ts'
import { assertRunMutation } from './mutation-guard.ts'

const schema = `
CREATE TABLE IF NOT EXISTS workflow_runs (
  id TEXT PRIMARY KEY, status TEXT NOT NULL, definition_json TEXT NOT NULL, header_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS node_runs (
  run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL, status TEXT NOT NULL, data_json TEXT NOT NULL,
  PRIMARY KEY (run_id,node_id)
);
CREATE TABLE IF NOT EXISTS node_attempts (
  run_id TEXT NOT NULL, node_id TEXT NOT NULL, attempt INTEGER NOT NULL,
  status TEXT NOT NULL, idempotency_key TEXT NOT NULL, data_json TEXT NOT NULL,
  PRIMARY KEY(run_id,node_id,attempt),
  FOREIGN KEY(run_id,node_id) REFERENCES node_runs(run_id,node_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS workflow_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  type TEXT NOT NULL, node_id TEXT, time INTEGER NOT NULL, detail_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_run ON workflow_events(run_id,id);
CREATE TABLE IF NOT EXISTS scheduler_owner (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), pid INTEGER NOT NULL, token TEXT NOT NULL
);
`

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}
type Header = Omit<WorkflowRun, 'nodes' | 'definition'>
type StoredNode = Omit<NodeRun, 'attemptHistory'>

/** SQLite 单进程持久存储。每次状态变更、尝试、事件使用同一 BEGIN IMMEDIATE 事务。 */
export class SQLiteStore implements RunStore {
  protected readonly db: DatabaseSync
  private readonly token = randomUUID()
  private readonly interrupted = new Set<string>()
  private closed = false

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const created = path !== ':memory:' && !existsSync(path)
    this.db = new DatabaseSync(path)
    if (created) chmodSync(path, 0o600)
    try {
      this.db.exec(
        'PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;',
      )
      this.db.exec(schema)
      this.atomic(() => {
        const owner = this.db.prepare('SELECT pid FROM scheduler_owner WHERE singleton=1').get()
        if (owner && alive(Number(owner.pid))) throw Error('数据库已有活动调度器')
        this.db
          .prepare('INSERT OR REPLACE INTO scheduler_owner(singleton,pid,token) VALUES(1,?,?)')
          .run(process.pid, this.token)
        for (const row of this.db
          .prepare("SELECT id FROM workflow_runs WHERE status='running'")
          .all())
          this.interrupted.add(String(row.id))
      }, false)
    } catch (error) {
      this.db.close()
      this.closed = true
      throw error
    }
  }

  /** 创建运行与初始节点、事件同事务。 */
  create(run: WorkflowRun): void {
    this.atomic(() => {
      const { definition, nodes, ...header } = run
      this.db
        .prepare('INSERT INTO workflow_runs(id,status,definition_json,header_json) VALUES(?,?,?,?)')
        .run(run.id, run.status, JSON.stringify(definition), JSON.stringify(header))
      for (const node of Object.values(nodes)) this.writeNode(run.id, node)
      this.record(undefined, run)
    })
  }

  read(id: string): WorkflowRun {
    this.ensureOpen()
    return this.readRun(id)
  }

  /** 列表读取冻结运行，用于本地历史；不写入状态。 */
  list(): WorkflowRun[] {
    this.ensureOpen()
    return this.db
      .prepare('SELECT id FROM workflow_runs ORDER BY rowid DESC')
      .all()
      .map((row) => this.readRun(String(row.id)))
  }

  update(id: string, mutate: (run: WorkflowRun) => void): WorkflowRun {
    return this.atomic(() => this.change(id, mutate))
  }

  /** 只有本次取得所有权时已存在的 running 才是上一进程遗留运行。 */
  interruptedIds(): string[] {
    return [...this.interrupted]
  }
  recoverInterrupted(id: string, mutate: (run: WorkflowRun) => void): WorkflowRun {
    if (!this.interrupted.has(id)) throw Error('该运行不是上一进程遗留的中断运行')
    const result = this.atomic(() => this.change(id, mutate))
    this.interrupted.delete(id)
    return result
  }

  events(id: string): WorkflowEvent[] {
    return this.eventsAfter(id, 0, 1_000_000)
  }

  /** 持久化 cursor；只读取当前 run 的增量事件。 */
  eventsAfter(id: string, after: number, limit = 500): WorkflowEvent[] {
    this.read(id)
    return this.db
      .prepare('SELECT * FROM workflow_events WHERE run_id=? AND id>? ORDER BY id LIMIT ?')
      .all(id, after, limit)
      .map((row) => ({
        id: Number(row.id),
        runId: String(row.run_id),
        type: String(row.type) as WorkflowEvent['type'],
        time: Number(row.time),
        detail: JSON.parse(String(row.detail_json)) as WorkflowEvent['detail'],
        ...(row.node_id !== null ? { nodeId: String(row.node_id) } : {}),
      }))
  }

  /** 活跃执行不能释放调度器锁；崩溃由下一进程发现并恢复。 */
  close(): void {
    if (this.closed) return
    this.atomic(() => {
      const live = this.db
        .prepare("SELECT id FROM workflow_runs WHERE status='running'")
        .all()
        .some((r) => !this.interrupted.has(String(r.id)))
      if (live) throw Error('仍有活动运行，必须先等待安全边界')
      this.db.prepare('DELETE FROM scheduler_owner WHERE singleton=1 AND token=?').run(this.token)
    })
    this.db.close()
    this.closed = true
  }

  private ensureOpen() {
    if (this.closed) throw Error('数据库已关闭')
  }
  protected atomic<T>(fn: () => T, verify = true): T {
    this.ensureOpen()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (
        verify &&
        this.db.prepare('SELECT token FROM scheduler_owner WHERE singleton=1').get()?.token !==
          this.token
      )
        throw Error('调度器所有权失效')
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private readRun(id: string): WorkflowRun {
    const row = this.db
      .prepare('SELECT definition_json,header_json FROM workflow_runs WHERE id=?')
      .get(id)
    if (!row) throw Error('运行不存在：' + id)
    const header = JSON.parse(String(row.header_json)) as Header
    const definition = JSON.parse(String(row.definition_json)) as ParsedWorkflow
    const nodes: Record<string, NodeRun> = {}
    for (const item of this.db
      .prepare('SELECT data_json FROM node_runs WHERE run_id=? ORDER BY rowid')
      .all(id)) {
      const node = JSON.parse(String(item.data_json)) as StoredNode
      nodes[node.id] = { ...node, attemptHistory: [] }
    }
    for (const item of this.db
      .prepare(
        'SELECT node_id,data_json FROM node_attempts WHERE run_id=? ORDER BY node_id,attempt',
      )
      .all(id)) {
      nodes[String(item.node_id)]!.attemptHistory!.push(
        JSON.parse(String(item.data_json)) as NodeAttempt,
      )
    }
    return { ...header, definition, nodes }
  }

  private change(id: string, mutate: (run: WorkflowRun) => void): WorkflowRun {
    const before = this.readRun(id),
      after = structuredClone(before)
    mutate(after)
    if (isDeepStrictEqual(before, after)) return after
    assertRunMutation(before, after)
    after.updatedAt = Date.now()
    const { definition: _, nodes, ...header } = after
    if (
      this.db
        .prepare('UPDATE workflow_runs SET status=?,header_json=? WHERE id=? AND status=?')
        .run(after.status, JSON.stringify(header), id, before.status).changes !== 1
    )
      throw Error('运行状态已变化')
    for (const node of Object.values(nodes)) {
      if (!before.nodes[node.id]) throw Error('不允许修改运行节点')
      if (!isDeepStrictEqual(node, before.nodes[node.id])) this.writeNode(id, node)
    }
    this.record(before, after)
    return after
  }

  private writeNode(runId: string, node: NodeRun) {
    const { attemptHistory, ...data } = node
    this.db
      .prepare(
        'INSERT INTO node_runs(run_id,node_id,status,data_json) VALUES(?,?,?,?) ON CONFLICT(run_id,node_id) DO UPDATE SET status=excluded.status,data_json=excluded.data_json',
      )
      .run(runId, node.id, node.status, JSON.stringify(data))
    for (const attempt of attemptHistory ?? []) {
      this.db
        .prepare(
          'INSERT INTO node_attempts(run_id,node_id,attempt,status,idempotency_key,data_json) VALUES(?,?,?,?,?,?) ON CONFLICT(run_id,node_id,attempt) DO UPDATE SET status=excluded.status,data_json=excluded.data_json',
        )
        .run(
          runId,
          node.id,
          attempt.attempt,
          attempt.status,
          attempt.idempotencyKey,
          JSON.stringify(attempt),
        )
    }
  }

  private record(before: WorkflowRun | undefined, after: WorkflowRun) {
    const insert = this.db.prepare(
      'INSERT INTO workflow_events(run_id,type,node_id,time,detail_json) VALUES(?,?,?,?,?)',
    )
    for (const e of deriveEvents(before, after))
      insert.run(e.runId, e.type, e.nodeId ?? null, e.time, JSON.stringify(e.detail))
  }
}
