import type { WorkflowEvent } from '../../../../src/types.ts'
export function RunLogPanel({ events, nodeId }: { events: WorkflowEvent[]; nodeId?: string }) {
  const list = nodeId ? events.filter((e) => e.nodeId === nodeId) : events
  return (
    <div className="h-full overflow-auto p-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold">执行事件</h3>
        <span className="text-xs text-muted-foreground">{list.length} 条</span>
      </div>
      {list.length === 0 ? (
        <p className="py-3 text-xs text-muted-foreground">暂无真实执行事件</p>
      ) : (
        <ol className="space-y-1.5 font-mono text-[11px]">
          {[...list].reverse().map((event) => (
            <li key={event.id} className="flex flex-wrap gap-2 border-b pb-1.5">
              <time className="text-muted-foreground">
                {new Date(event.time).toLocaleTimeString()}
              </time>
              <span className="font-semibold text-primary">{event.type}</span>
              {event.nodeId && <span>{event.nodeId}</span>}
              <span className="break-all text-muted-foreground">
                {JSON.stringify(event.detail)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
