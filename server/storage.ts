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
