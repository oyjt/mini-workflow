import { useEffect } from 'react'
import { ApiError } from '../api/client.ts'
import { eventSchema, runSchema, runs } from '../api/runs.ts'
import { useRunStore } from '../stores/run-store.ts'
/** EventSource 原生重连自动携带 Last-Event-ID；刷新重新补齐持久化历史。 */
export function useWorkflowEvents(id: string) {
  useEffect(() => {
    const s = useRunStore.getState()
    s.reset(id)
    const abort = new AbortController()
    let closed = false,
      eventSnapshotReceived = false
    void runs
      .get(id, abort.signal)
      .then((run) => {
        if (!closed && !eventSnapshotReceived) s.snapshot(run)
      })
      .catch((e) => {
        if (!closed) {
          s.setError(e instanceof Error ? e.message : '加载运行失败')
          if (e instanceof ApiError && e.status === 404) source.close()
        }
      })
    const source = new EventSource('/api/runs/' + encodeURIComponent(id) + '/events')
    source.onopen = () => {
      if (!closed) s.setConnection('connected')
    }
    source.onerror = () => {
      if (!closed) s.setConnection('disconnected')
    }
    source.addEventListener('deleted', () => {
      source.close()
      if (!closed) {
        s.reset(id)
        s.setError('运行记录已删除')
        s.setConnection('disconnected')
      }
    })
    source.addEventListener('workflow', (event: MessageEvent<string>) => {
      if (closed) return
      try {
        s.event(eventSchema.parse(JSON.parse(event.data)))
      } catch {
        s.setError('收到无效执行事件')
      }
    })
    source.addEventListener('snapshot', (event: MessageEvent<string>) => {
      if (closed) return
      try {
        eventSnapshotReceived = true
        s.snapshot(runSchema.parse(JSON.parse(event.data)))
      } catch {
        s.setError('收到无效运行快照')
      }
    })
    return () => {
      closed = true
      abort.abort()
      source.close()
    }
  }, [id])
}
