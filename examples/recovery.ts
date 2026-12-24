import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ExecutorRegistry, SQLiteStore, WorkflowEngine } from '../src/index.ts'

// 真 SQLite：先挂起人工审批，关闭连接，重新打开数据库继续原运行快照。
// 实际 SIGKILL 的故障恢复与人工核实见 tests/recovery.test.ts。
const directory = mkdtempSync(join(tmpdir(), 'mini-workflow-example-'))
const path = join(directory, 'workflow.sqlite')
const registry = new ExecutorRegistry().register('mock', (ctx) => ({
  node: ctx.nodeId,
  upstream: ctx.upstream,
}))
let store = new SQLiteStore(path)
try {
  let engine = new WorkflowEngine(registry, { store })
  const id = engine.createRun({
    id: 'recovery',
    nodes: [
      { id: 'prepare', executor: 'mock' },
      { id: 'review', kind: 'approval' },
      { id: 'deliver', executor: 'mock' },
    ],
    edges: [
      { from: 'prepare', to: 'review' },
      { from: 'review', to: 'deliver' },
    ],
  })
  console.log('挂起：', (await engine.execute(id)).status)
  store.close()

  store = new SQLiteStore(path)
  engine = new WorkflowEngine(registry, { store })
  // 只有上一进程遗留的 running 才进入 recover，不对正常等待审批的 run 重置。
  for (const interrupted of engine.interruptedIds()) engine.recover(interrupted)
  engine.approve(id, 'review', { approved: true, output: { message: '人工确认' } })
  const run = await engine.resume(id)
  console.log('恢复：', run.status, '前置尝试次数：', run.nodes.prepare?.attempts)
  console.log('持久事件：', store.events(id).length)
} finally {
  store.close()
  rmSync(directory, { recursive: true, force: true })
}
