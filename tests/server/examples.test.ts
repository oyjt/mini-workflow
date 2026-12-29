import { it, expect } from 'vitest'
import { createRegistry } from '../../server/executors.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { StudioStore } from '../../server/storage.ts'
import { StudioService } from '../../server/service.ts'
import { emptyDocument, defaultNode } from '../../studio/document.ts'
it('保留旧演示定义的读取与编辑，但禁止模拟运行', () => {
  const store = new StudioStore(':memory:')
  try {
    const doc = emptyDocument('legacy')
    expect(() => defaultNode('demo-agent', 'old')).toThrow(/已停用/)
    expect(defaultNode('task', 'new').config).not.toHaveProperty('failAttempts')
    doc.definition.nodes.push({
      id: 'old',
      executor: 'demo-agent',
      idempotent: true,
      config: { prompt: '', delayMs: 100, simulateFailure: false },
    })
    doc.meta.old = { type: 'demo-agent', title: '旧节点' }
    doc.layout.nodes.old = { x: 200, y: 100 }
    const saved = store.createDocument(doc)
    const service = new StudioService(store, new WorkflowEngine(createRegistry(null), { store }))
    expect(store.getDocument('legacy').meta.old?.type).toBe('demo-agent')
    expect(() => service.start('legacy', saved.version, null)).toThrow(/已停用/)
    expect(store.listDocuments()).toHaveLength(1)
  } finally {
    store.close()
  }
})
