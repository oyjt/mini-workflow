import { it, expect } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { StudioStore } from '../../server/storage.ts'
import { emptyDocument, defaultNode, validateDocument } from '../../studio/document.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { createRegistry } from '../../server/executors.ts'
it('旧布尔字段惰性兼容、重复读取幂等、明确重新保存才标准化，冻结历史不写回', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tools-migration-')),
    path = join(dir, 'test.sqlite')
  let store = new StudioStore(path)
  try {
    const doc = emptyDocument('old', '历史定义')
    doc.definition.nodes.push({
      ...defaultNode('agent', 'a'),
      config: { allowReadWebpage: true, allowWebSearch: false },
    })
    doc.meta.a = { title: '历史 Agent', type: 'agent' }
    doc.layout.nodes.a = { x: 300, y: 100 }
    doc.definition.edges = [
      { from: 'start', to: 'a' },
      { from: 'a', to: 'end' },
    ]
    doc.version = 1
    const engine = new WorkflowEngine(createRegistry(null), { store })
    const id = engine.createRun(doc.definition, '历史输入')
    store.close()
    let sql = new DatabaseSync(path)
    const original = JSON.stringify(doc)
    sql
      .prepare('INSERT INTO studio_workflows(id,version,document_json) VALUES(?,?,?)')
      .run('old', 1, original)
    sql.close()
    store = new StudioStore(path)
    const loaded = store.getDocument('old')
    expect(loaded.definition.nodes.find((n) => n.id === 'a')?.config).toMatchObject({
      tools: ['readWebpage'],
    })
    expect(store.getDocument('old')).toEqual(loaded)
    expect(validateDocument(loaded)).toEqual(loaded)
    expect(store.read(id).definition.nodes.find((n) => n.id === 'a')?.config).toMatchObject({
      allowReadWebpage: true,
      allowWebSearch: false,
    })
    sql = new DatabaseSync(path)
    expect(
      sql.prepare('SELECT document_json FROM studio_workflows WHERE id=?').get('old')
        ?.document_json,
    ).toBe(original)
    sql.close()
    store.updateDocument(loaded)
    sql = new DatabaseSync(path)
    const saved = String(
      sql.prepare('SELECT document_json FROM studio_workflows WHERE id=?').get('old')
        ?.document_json,
    )
    expect(saved).not.toContain('allowReadWebpage')
    expect(saved).toContain('readWebpage')
    sql.close()
    expect(store.read(id).definition.nodes.find((n) => n.id === 'a')?.config).toMatchObject({
      allowReadWebpage: true,
      allowWebSearch: false,
    })
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
