import { it, expect } from 'vitest'
import { useRunStore } from '../../web/src/stores/run-store.ts'
it('运行事件按持久化 ID 去重并拒绝跨运行事件', () => {
  const s = useRunStore.getState()
  s.reset('a')
  const e = { id: 5, runId: 'a', type: 'run_created' as const, time: 1, detail: null }
  s.event(e)
  s.event(e)
  s.event({ ...e, id: 4 })
  s.event({ ...e, id: 6, runId: 'b' })
  expect(useRunStore.getState().events).toEqual([e])
  expect(useRunStore.getState().cursor).toBe(5)
})
