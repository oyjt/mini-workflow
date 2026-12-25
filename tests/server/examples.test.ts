import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { studioExamples } from '../../studio/examples.ts'
import { createRegistry } from '../../server/executors.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { StudioStore } from '../../server/storage.ts'
import { validateDocument } from '../../studio/document.ts'
import { z } from 'zod'
describe('Studio 示例工作流', () => {
  for (const doc of studioExamples.filter(
    (d) => !['knowledge', 'softwareAI'].includes(d.definition.id),
  )) {
    it(doc.name + ' 可导入并真实执行', async () => {
      expect(
        validateDocument(
          JSON.parse(readFileSync('examples/studio/' + doc.definition.id + '.json', 'utf8')),
        ),
      ).toEqual(doc)
      const store = new StudioStore(':memory:'),
        engine = new WorkflowEngine(createRegistry(), { store })
      try {
        const fast = structuredClone(doc)
        for (const node of fast.definition.nodes)
          if (
            node.config &&
            typeof node.config === 'object' &&
            !Array.isArray(node.config) &&
            'delayMs' in node.config
          )
            node.config.delayMs = 1
        const id = engine.createRun(
          fast.definition,
          { ok: true, requirement: '实现可视化工作流' },
          z.json().parse(fast),
        )
        let r = await engine.execute(id)
        if (r.status === 'waiting_approval') {
          for (const node of Object.values(r.nodes).filter((n) => n.status === 'waiting_approval'))
            engine.approve(id, node.id, { approved: true })
          r = await engine.resume(id)
        }
        expect(r.status).toBe('succeeded')
        if (doc.definition.id === 'coding') {
          expect(r.nodes.frontend?.status).toBe('succeeded')
          expect(r.nodes.backend?.status).toBe('succeeded')
          expect(r.nodes.report?.status).toBe('skipped')
          expect(r.nodes.delivery?.status).toBe('succeeded')
          expect(r.nodes.review?.input?.upstream).toHaveProperty('frontend')
          expect(r.nodes.review?.input?.upstream).toHaveProperty('backend')
          expect(r.nodes.requirements?.output).toHaveProperty('simulated', true)
        }
        if (doc.definition.id === 'retry') expect(r.nodes.retryTask?.attempts).toBe(2)
      } finally {
        store.close()
      }
    })
  }
  it('软件研发测试失败只走报告分支，无审批和交付', async () => {
    const doc = structuredClone(studioExamples.find((d) => d.definition.id === 'coding')!)
    for (const node of doc.definition.nodes)
      if (
        node.config &&
        typeof node.config === 'object' &&
        !Array.isArray(node.config) &&
        'delayMs' in node.config
      ) {
        node.config.delayMs = 1
        if (node.id === 'test') node.config.simulateFailure = true
      }
    const store = new StudioStore(':memory:'),
      engine = new WorkflowEngine(createRegistry(), { store })
    try {
      const id = engine.createRun(doc.definition, { requirement: '模拟失败' })
      const run = await engine.execute(id)
      expect(run.status).toBe('succeeded')
      expect(run.nodes.report?.status).toBe('succeeded')
      expect(run.nodes.approval?.status).toBe('skipped')
      expect(run.nodes.delivery?.status).toBe('skipped')
    } finally {
      store.close()
    }
  })
})
