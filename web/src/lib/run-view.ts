import type { WorkflowRun, WorkflowEvent, JsonValue } from '../../../src/types.ts'
import { documentSchema, inferType } from '../../../studio/document.ts'
import { toFlow } from './adapter.ts'
import type { FlowData } from './adapter.ts'
import type { WorkflowDocument } from '../../../studio/document.ts'
export function runDocument(run: WorkflowRun): WorkflowDocument {
  const frozen = documentSchema.safeParse(run.metadata)
  if (frozen.success) return { ...frozen.data, definition: run.definition }
  return {
    name: run.definition.id,
    version: 0,
    definition: run.definition,
    layout: {
      nodes: Object.fromEntries(
        run.definition.nodes.map((n, index) => [
          n.id,
          { x: (index % 4) * 290, y: Math.floor(index / 4) * 160 },
        ]),
      ),
      viewport: { x: 0, y: 0, zoom: 1 },
      direction: 'LR',
    },
    meta: Object.fromEntries(
      run.definition.nodes.map((n) => [n.id, { title: n.id, type: inferType(n) }]),
    ),
  }
}
/** 连线以持久化路由决定着色；只读画布不写 editor store。 */
export function runFlow(run: WorkflowRun, events: WorkflowEvent[], selected = ''): FlowData {
  const flow = toFlow(runDocument(run))
  const routes = new Map<string, string>()
  for (const e of events) {
    if (
      e.type !== 'route_selected' ||
      typeof e.detail !== 'object' ||
      e.detail === null ||
      Array.isArray(e.detail)
    )
      continue
    routes.set(String(e.detail.from) + ':' + String(e.detail.to), String(e.detail.state))
  }
  return {
    ...flow,
    nodes: flow.nodes.map((n) => ({
      ...n,
      selected: n.id === selected,
      data: { ...n.data, status: run.nodes[n.id]?.status },
    })),
    edges: flow.edges.map((e) => {
      const route = routes.get(e.id)
      return {
        ...e,
        data: {
          ...e.data!,
          route: route === 'success' || route === 'failure' || route === 'skip' ? route : 'pending',
        },
        animated: route === 'success' && run.nodes[e.target]?.status === 'running',
        style: {
          stroke:
            route === 'success'
              ? '#16a34a'
              : route === 'failure'
                ? '#ef4444'
                : route === 'skip'
                  ? '#9ca3af'
                  : 'var(--muted-foreground)',
          strokeWidth: route === 'success' ? 2.5 : 1.5,
          strokeDasharray: route === 'skip' ? '5 5' : undefined,
          opacity: route === 'skip' ? 0.5 : 1,
        },
        label: route === 'skip' ? (e.label ? e.label + ' · 跳过' : '跳过') : e.label,
      }
    }),
  }
}
export const runLabels: Record<WorkflowRun['status'], string> = {
  pending: '待启动',
  running: '运行中',
  succeeded: '成功',
  failed: '失败',
  waiting_approval: '待审批',
  paused: '已暂停',
  uncertain: '需核实',
  cancelled: '已取消',
}
export function elapsed(run: Pick<WorkflowRun, 'createdAt' | 'updatedAt'>) {
  return Math.max(0, run.updatedAt - run.createdAt)
}

/** 依照持久化尝试时间及真实事件排序；实际重叠区间标记并行，不猜测调度顺序。 */
export function timelineNodes(run: WorkflowRun, events: WorkflowEvent[]) {
  const nodes = Object.values(run.nodes).map((node) => {
    const attempts = node.attemptHistory ?? []
    const first = attempts[0]?.startedAt
    const transition = events.find(
      (event) =>
        event.nodeId === node.id &&
        event.type === 'node_status' &&
        typeof event.detail === 'object' &&
        event.detail !== null &&
        !Array.isArray(event.detail) &&
        ['waiting_approval', 'skipped', 'cancelled', 'succeeded', 'failed', 'uncertain'].includes(
          String(event.detail.to),
        ),
    )
    return {
      node,
      startedAt: first ?? transition?.time,
      intervals: attempts.map(
        (a) =>
          [
            a.startedAt,
            a.finishedAt ?? (a.status === 'running' ? Number.POSITIVE_INFINITY : a.startedAt),
          ] as const,
      ),
    }
  })
  return nodes
    .sort((a, b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity))
    .map((item) => ({
      ...item,
      parallel: nodes.some(
        (other) =>
          other !== item &&
          item.intervals.some(([start, end]) =>
            other.intervals.some(([otherStart, otherEnd]) => start < otherEnd && otherStart < end),
          ),
      ),
    }))
}

/** End 冻结的直接交付物与有实际消费证据的中间成果分开，不猜测或重放。 */
export function finalArtifacts(run: WorkflowRun) {
  const entries: {
    key: string
    nodeId: string
    value: JsonValue | undefined
    verification: boolean
    secondary: boolean
  }[] = []
  const business = (id: string) => {
    const def = run.definition.nodes.find((n) => n.id === id)
    return def?.executor !== 'verify' && def?.kind !== 'approval'
  }
  const consumes = (child: string, parent: string, seen = new Set<string>()): boolean => {
    if (seen.has(child)) return false
    seen.add(child)
    return Object.keys(run.nodes[child]?.input?.upstream ?? {}).some(
      (id) => id === parent || consumes(id, parent, seen),
    )
  }
  for (const end of run.definition.nodes.filter(
    (n) => n.executor === 'end' && run.nodes[n.id]?.status === 'succeeded',
  )) {
    const output = run.nodes[end.id]?.output
    if (output && typeof output === 'object' && !Array.isArray(output)) {
      const keys = Object.keys(output)
      for (const key of keys)
        entries.push({
          key: end.id + ':' + key,
          nodeId: key,
          value: output[key],
          verification: run.definition.nodes.some((n) => n.id === key && n.executor === 'verify'),
          secondary:
            !business(key) ||
            keys.some((other) => other !== key && business(other) && consumes(other, key)),
        })
    } else
      entries.push({
        key: end.id,
        nodeId: end.id,
        value: output,
        verification: false,
        secondary: false,
      })
  }
  return {
    primary: entries.filter((e) => !e.secondary),
    secondary: entries
      .filter((e) => e.secondary)
      .sort((a, b) => Number(b.verification) - Number(a.verification)),
  }
}
