import { create } from 'zustand'
import type { WorkflowRun, WorkflowEvent } from '../../../src/types.ts'
type State = {
  runId: string
  run: WorkflowRun | null
  events: WorkflowEvent[]
  cursor: number
  connection: 'connecting' | 'connected' | 'disconnected'
  error: string
  reset: (id: string) => void
  snapshot: (run: WorkflowRun) => void
  event: (event: WorkflowEvent) => void
  setConnection: (status: State['connection']) => void
  setError: (message: string) => void
}
export const useRunStore = create<State>((set, get) => ({
  runId: '',
  run: null,
  events: [],
  cursor: 0,
  connection: 'connecting',
  error: '',
  reset: (runId) =>
    set({ runId, run: null, events: [], cursor: 0, connection: 'connecting', error: '' }),
  snapshot: (run) => {
    const s = get()
    if (run.id === s.runId && (!s.run || run.updatedAt >= s.run.updatedAt)) set({ run })
  },
  event: (event) => {
    const s = get()
    if (event.runId === s.runId && event.id > s.cursor)
      set({ events: [...s.events, event], cursor: event.id })
  },
  setConnection: (connection) => set({ connection }),
  setError: (error) => set({ error }),
}))
