import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import { expect, it } from 'vitest'
import { defaultNode, emptyDocument } from '../../studio/document.ts'
import type { WorkflowRun } from '../../src/types.ts'
import type { ParsedDocument } from '../../studio/document.ts'
async function start(db: string) {
  const child = spawn(process.execPath, ['server/index.ts'], {
    env: { ...process.env, STUDIO_DB: db, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const url = await new Promise<string>((resolve, reject) => {
    let output = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(Error('服务启动超时：' + output))
    }, 7000)
    child.stdout.on('data', (chunk) => {
      output += String(chunk)
      const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/)
      if (match) {
        clearTimeout(timer)
        resolve(match[0])
      }
    })
    child.stderr.on('data', (chunk) => {
      output += String(chunk)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(Error('服务退出：' + code + ' ' + output))
    })
  })
  return { child, url }
}
async function stop(c: ChildProcess) {
  if (c.exitCode !== null || c.signalCode !== null) return
  const exited = once(c, 'exit')
  c.kill('SIGKILL')
  await exited
}
async function call<T>(url: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    url + '/api' + path,
    body === undefined
      ? undefined
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
  )
  if (!r.ok) throw Error('API ' + r.status + ' ' + (await r.text()))
  return (await r.json()) as T
}
async function wait(url: string, id: string, predicate: (run: WorkflowRun) => boolean) {
  for (let i = 0; i < 150; i++) {
    const run = await call<WorkflowRun>(url, '/runs/' + id)
    if (predicate(run)) return run
    await delay(15)
  }
  throw Error('等待运行状态超时')
}
it('真实 Hono 进程 SIGKILL、重启恢复、安全续跑且已完成节点不重放', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-recovery-')),
    db = join(dir, 'data.sqlite')
  let child: ChildProcess | undefined
  try {
    let server = await start(db)
    child = server.child
    const doc = emptyDocument('restart')
    doc.definition.nodes.splice(1, 0, {
      ...defaultNode('task', 'slow'),
      config: { delayMs: 700, value: '完成' },
      retry: { maxAttempts: 2, initialDelayMs: 0 },
    })
    doc.meta.slow = { type: 'task', title: '持久化任务' }
    doc.layout.nodes.slow = { x: 230, y: 100 }
    doc.definition.edges = [
      { from: 'start', to: 'slow' },
      { from: 'slow', to: 'end' },
    ]
    const saved = await call<ParsedDocument>(server.url, '/workflows', doc)
    const run = await call<WorkflowRun>(server.url, '/workflows/restart/runs', {
      version: saved.version,
    })
    await wait(server.url, run.id, (r) => r.nodes.slow?.status === 'running')
    await stop(child)
    server = await start(db)
    child = server.child
    const paused = await call<WorkflowRun>(server.url, '/runs/' + run.id)
    expect(paused.status).toBe('paused')
    expect(paused.nodes.start?.status).toBe('succeeded')
    expect(paused.nodes.slow?.attemptHistory?.[0]?.status).toBe('uncertain')
    await call(server.url, '/runs/' + run.id + '/resume', {})
    const finished = await wait(server.url, run.id, (r) => r.status === 'succeeded')
    expect(finished.nodes.start?.attempts).toBe(1)
    expect(finished.nodes.slow?.attempts).toBe(2)
    expect(finished.metadata).toEqual(run.metadata)
  } finally {
    if (child) await stop(child)
    rmSync(dir, { recursive: true, force: true })
  }
}, 15000)
