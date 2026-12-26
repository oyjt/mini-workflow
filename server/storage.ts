import { isRunTerminal } from '../src/state.ts'
import type { WorkflowRun } from '../src/types.ts'
import { SQLiteStore } from '../src/storage/sqlite.ts'
import { validateDocument } from '../studio/document.ts'
import type { ParsedDocument, WorkflowDocument } from '../studio/document.ts'

export class StudioError extends Error {
  readonly status: 400 | 404 | 409
  constructor(message: string, status: 400 | 404 | 409 = 400) {
    super(message)
    this.status = status
  }
}

/** 单个 SQLite 连接与 Core 调度器共享原子事务；模板与冻结运行分别管理。 */
export class StudioStore extends SQLiteStore {
  private readonly listeners = new Map<string, Set<() => void>>()
  /** 订阅仅作唤醒；真实事件来自 SQLite，提交后通知。 */
  subscribe(id: string, listener: () => void): () => void {
    const set = this.listeners.get(id) ?? new Set<() => void>()
    set.add(listener)
    this.listeners.set(id, set)
    return () => {
      set.delete(listener)
      if (!set.size) this.listeners.delete(id)
    }
  }
  private notify(id: string) {
    for (const listener of this.listeners.get(id) ?? []) listener()
  }
  override create(run: WorkflowRun) {
    super.create(run)
    this.notify(run.id)
  }
  override update(id: string, mutate: (run: WorkflowRun) => void) {
    const run = super.update(id, mutate)
    this.notify(id)
    return run
  }
  override recoverInterrupted(id: string, mutate: (run: WorkflowRun) => void) {
    const run = super.recoverInterrupted(id, mutate)
    this.notify(id)
    return run
  }

  constructor(path: string) {
    super(path)
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS studio_workflows(id TEXT PRIMARY KEY, version INTEGER NOT NULL, document_json TEXT NOT NULL)',
    )
  }
  /** 终态历史清理：事件、尝试和节点记录由外键级联；返工谱系不能悬空。 */
  deleteRuns(ids: string[], assertInactive: (id: string) => void): number {
    const selected = new Set(ids)
    const deleted = this.atomic(() => {
      const all = this.list()
      for (const id of selected) {
        const run = all.find((item) => item.id === id)
        if (!run) throw new StudioError('运行不存在：' + id, 404)
        assertInactive(id)
        if (
          !isRunTerminal(run.status) ||
          Object.values(run.nodes).some((node) => node.status === 'uncertain')
        )
          throw new StudioError('只能删除已成功、失败或取消且无待核实节点的运行', 409)
      }
      if (
        all.some(
          (run) =>
            !selected.has(run.id) &&
            run.rework &&
            (selected.has(run.rework.parentId) || selected.has(run.rework.rootId)),
        )
      )
        throw new StudioError('存在引用该运行的返工记录，请一并选择相关记录', 409)
      // 保留父级但删除任何子级都会改变 autoRework 的已存在子运行判断，
      // 重启可能意外重放模型调用。要求显式选择整个关联谱系。
      if (
        all.some((run) => selected.has(run.id) && run.rework && !selected.has(run.rework.parentId))
      )
        throw new StudioError('存在关联的上游返工记录，请一并选择整个返工谱系', 409)
      const remove = this.db.prepare('DELETE FROM workflow_runs WHERE id=?')
      for (const id of selected) remove.run(id)
      return selected.size
    })
    for (const id of selected) this.notify(id)
    return deleted
  }
  listDocuments(): ParsedDocument[] {
    return this.db
      .prepare('SELECT document_json FROM studio_workflows ORDER BY rowid DESC')
      .all()
      .map((row) => validateDocument(JSON.parse(String(row.document_json))))
  }
  getDocument(id: string): ParsedDocument {
    const row = this.db.prepare('SELECT document_json FROM studio_workflows WHERE id=?').get(id)
    if (!row) throw new StudioError('工作流不存在', 404)
    return validateDocument(JSON.parse(String(row.document_json)))
  }
  createDocument(value: WorkflowDocument): ParsedDocument {
    const doc = validateDocument(value)
    return this.atomic(() => {
      if (this.db.prepare('SELECT id FROM studio_workflows WHERE id=?').get(doc.definition.id))
        throw new StudioError('工作流 ID 已存在', 409)
      doc.version = 1
      this.db
        .prepare('INSERT INTO studio_workflows(id,version,document_json) VALUES(?,?,?)')
        .run(doc.definition.id, doc.version, JSON.stringify(doc))
      return doc
    })
  }
  updateDocument(value: WorkflowDocument): ParsedDocument {
    const doc = validateDocument(value)
    return this.atomic(() => {
      const version = doc.version
      this.getDocument(doc.definition.id)
      doc.version++
      if (
        this.db
          .prepare('UPDATE studio_workflows SET version=?,document_json=? WHERE id=? AND version=?')
          .run(doc.version, JSON.stringify(doc), doc.definition.id, version).changes !== 1
      )
        throw new StudioError('版本冲突，请重新加载工作流', 409)
      return doc
    })
  }
  deleteDocument(id: string, version: number): void {
    this.atomic(() => {
      this.getDocument(id)
      if (
        this.db.prepare('DELETE FROM studio_workflows WHERE id=? AND version=?').run(id, version)
          .changes !== 1
      )
        throw new StudioError('版本冲突，请重新加载工作流', 409)
    })
  }
}
