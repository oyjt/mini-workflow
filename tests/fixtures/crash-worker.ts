import { appendFileSync, writeFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import {
  ExecutorRegistry,
  SQLiteStore,
  WorkflowEngine,
  type WorkflowDefinition,
} from '../../src/index.ts'

const [mode, dir, scenario] = process.argv.slice(2) as [string, string, string]
const store = new SQLiteStore(join(dir, 'workflow.sqlite'))
const registry = new ExecutorRegistry().register('fixture', (ctx) => {
  if (ctx.nodeId === 'prepare') {
    appendFileSync(join(dir, 'prepare.txt'), 'prepare\n')
    return { ready: true }
  }
  if (ctx.nodeId === 'effect') {
    if (scenario === 'idempotent') {
      const key = createHash('sha256').update(ctx.idempotencyKey).digest('hex')
      try {
        writeFileSync(join(dir, 'effect-' + key), 'applied', { flag: 'wx' })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
      appendFileSync(join(dir, 'invocations.txt'), String(ctx.attempt) + '\n')
    } else appendFileSync(join(dir, 'effect.txt'), 'applied\n')
    // 外部副作用已经落盘，故意在 workflow 原子结果事务前杀掉整个进程。
    if (mode === 'start' || mode === 'recover-kill') process.kill(process.pid, 'SIGKILL')
    return { receipt: 'external-receipt' }
  }
  appendFileSync(join(dir, 'deliver.txt'), 'deliver\n')
  return ctx.upstream
})
const engine = new WorkflowEngine(registry, { store, maxConcurrency: 1 })
const idFile = join(dir, 'run-id')
const definition: WorkflowDefinition =
  scenario === 'approval'
    ? {
        id: 'approval',
        nodes: [
          { id: 'prepare', executor: 'fixture' },
          { id: 'review', kind: 'approval' },
          { id: 'deliver', executor: 'fixture' },
        ],
        edges: [
          { from: 'prepare', to: 'review' },
          { from: 'review', to: 'deliver' },
        ],
      }
    : {
        id: 'crash',
        nodes: [
          { id: 'prepare', executor: 'fixture' },
          {
            id: 'effect',
            executor: 'fixture',
            idempotent: scenario === 'idempotent',
            retry: { maxAttempts: 2, initialDelayMs: 1 },
          },
          { id: 'deliver', executor: 'fixture' },
        ],
        edges: [
          { from: 'prepare', to: 'effect' },
          { from: 'effect', to: 'deliver' },
        ],
      }
if (mode === 'start') {
  const id = engine.createRun(definition)
  writeFileSync(idFile, id)
  const run = await engine.execute(id)
  console.log(JSON.stringify(run))
} else {
  const id = readFileSync(idFile, 'utf8')
  if (mode === 'recover' || mode === 'recover-kill') {
    const interrupted = engine.interruptedIds()
    if (interrupted.includes(id)) engine.recover(id)
    console.log(JSON.stringify({ interrupted, run: await engine.resume(id) }))
  } else if (mode === 'reconcile') {
    engine.reconcile(id, 'effect', {
      action: 'succeeded',
      output: { receipt: 'verified' },
      reason: '人工核对外部回执',
    })
    console.log(JSON.stringify(await engine.resume(id)))
  } else if (mode === 'approve-kill') {
    // 决定事务已提交，但尚未调用 resume；另一个进程必须能继续，不再要求新决定。
    engine.approve(id, 'review', { approved: true, output: { review: 'approved' } })
    process.kill(process.pid, 'SIGKILL')
  } else if (mode === 'approve-resume') {
    engine.approve(id, 'review', { approved: true, output: { review: 'approved' } })
    const run = await engine.resume(id)
    console.log(JSON.stringify({ run, events: store.events(id) }))
  }
}
store.close()
