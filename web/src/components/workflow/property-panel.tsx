import { useState } from 'react'
import { Settings2, Trash2 } from 'lucide-react'
import { z } from 'zod'
import { conditionSchema, joinRuleSchema, nodeSchema } from '../../../../src/schema.ts'
import { Button } from '../ui/button.tsx'
import { useEditorStore } from '../../stores/editor-store.ts'
import type { StudioNode, StudioEdge } from '../../lib/adapter.ts'

const control = 'w-full rounded-md border bg-background px-2.5 py-2 text-sm'
function JsonField({
  label,
  value,
  onCommit,
}: {
  label: string
  value: unknown
  onCommit: (value: unknown) => void
}) {
  const [draft, setDraft] = useState(JSON.stringify(value ?? null, null, 2)),
    [error, setError] = useState('')
  return (
    <label className="block text-xs font-medium">
      {label}
      <textarea
        aria-label={label}
        className={control + ' mt-1 min-h-24 font-mono text-xs'}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          try {
            onCommit(JSON.parse(draft))
            setError('')
          } catch (e) {
            setError(e instanceof Error ? e.message : '无效 JSON')
          }
        }}
      />
      {error && <span className="text-destructive">{error}</span>}
    </label>
  )
}
function NodeProperties({ node }: { node: StudioNode }) {
  const { definition, meta } = node.data
  const update = useEditorStore((s) => s.updateNode)
  const setDef = (patch: Partial<typeof definition>) =>
    update(node.id, { ...definition, ...patch }, meta)
  return (
    <div className="space-y-4">
      <label className="block text-xs font-medium">
        节点名称
        <input
          aria-label="节点名称"
          className={control + ' mt-1'}
          value={meta.title}
          onChange={(e) => update(node.id, definition, { ...meta, title: e.target.value })}
        />
      </label>
      <div className="text-[11px] text-muted-foreground break-all">ID: {node.id}</div>
      <label className="block text-xs font-medium">
        汇合规则
        <select
          aria-label="汇合规则"
          className={control + ' mt-1'}
          value={definition.join ?? 'all_success'}
          onChange={(e) => setDef({ join: joinRuleSchema.parse(e.target.value) })}
        >
          {joinRuleSchema.options.map((j) => (
            <option key={j}>{j}</option>
          ))}
        </select>
      </label>
      {definition.kind !== 'approval' && (
        <>
          <label className="block text-xs font-medium">
            超时（毫秒）
            <input
              aria-label="超时（毫秒）"
              className={control + ' mt-1'}
              type="number"
              min="1"
              value={definition.timeoutMs ?? ''}
              onChange={(e) =>
                setDef({ timeoutMs: e.target.value ? Number(e.target.value) : undefined })
              }
            />
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={definition.idempotent ?? false}
              onChange={(e) => setDef({ idempotent: e.target.checked })}
            />
            执行器可安全重试（幂等）
          </label>
          <JsonField
            key={node.id + 'retry'}
            label="重试策略 (JSON)"
            value={definition.retry ?? null}
            onCommit={(value) => {
              const parsed = nodeSchema.parse({ ...definition, retry: value ?? undefined })
              setDef({ retry: parsed.retry })
            }}
          />
          <JsonField
            key={node.id + 'config'}
            label="节点配置 (JSON)"
            value={definition.config ?? null}
            onCommit={(value) => setDef({ config: z.json().parse(value) })}
          />
        </>
      )}
      <Button
        size="sm"
        variant="outline"
        className="w-full text-destructive"
        onClick={() => useEditorStore.getState().remove(node.id)}
      >
        <Trash2 size={15} />
        删除节点
      </Button>
    </div>
  )
}
function EdgeProperties({ edge }: { edge: StudioEdge }) {
  return (
    <div className="space-y-4">
      <div className="rounded-md bg-muted p-3 text-xs break-all">
        {edge.source} → {edge.target}
      </div>
      <JsonField
        label="路由条件 (JSON)"
        value={edge.data?.definition.when ?? null}
        onCommit={(value) =>
          useEditorStore.getState().updateEdge(edge.id, {
            from: edge.source,
            to: edge.target,
            when: value === null ? undefined : conditionSchema.parse(value),
          })
        }
      />
      <Button
        variant="outline"
        size="sm"
        className="w-full text-destructive"
        onClick={() => useEditorStore.getState().changeEdges([{ type: 'remove', id: edge.id }])}
      >
        <Trash2 size={15} />
        删除连线
      </Button>
    </div>
  )
}
export function PropertyPanel() {
  const node = useEditorStore((s) => s.nodes.find((n) => n.selected)),
    edge = useEditorStore((s) => s.edges.find((e) => e.selected))
  return (
    <aside className="h-full overflow-auto p-4">
      <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold">
        <Settings2 size={16} />
        属性
      </h2>
      {node ? (
        <NodeProperties key={node.id} node={node} />
      ) : edge ? (
        <EdgeProperties key={edge.id} edge={edge} />
      ) : (
        <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
          选择节点或连线以配置属性
        </div>
      )}
    </aside>
  )
}
