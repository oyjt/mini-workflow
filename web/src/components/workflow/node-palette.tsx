import { useState } from 'react'
import { Search } from 'lucide-react'
import { useReactFlow } from '@xyflow/react'
import { palette, nodeTypeSchema } from '../../../../studio/document.ts'
import { icons } from '../../nodes/registry.tsx'
import { useEditorStore } from '../../stores/editor-store.ts'
export function NodePalette() {
  const [search, setSearch] = useState('')
  const { screenToFlowPosition } = useReactFlow()
  return (
    <section className="h-full overflow-auto p-4">
      <h2 className="font-semibold text-sm">节点库</h2>
      <p className="mt-1 text-xs text-muted-foreground">点击或拖入画布</p>
      <div className="mt-4 flex items-center gap-2 rounded-md border bg-background px-2">
        <Search size={15} className="text-muted-foreground" />
        <input
          aria-label="搜索节点"
          placeholder="搜索节点"
          className="min-w-0 w-full bg-transparent! p-2 text-sm outline-none"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {['流程控制', 'AI 与工具', '执行节点'].map((group) => (
        <div key={group} className="mt-5">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {group}
          </h3>
          <div className="space-y-2">
            {nodeTypeSchema.options
              .filter(
                (type) =>
                  palette[type].group === group &&
                  (palette[type].label + palette[type].description + type)
                    .toLowerCase()
                    .includes(search.toLowerCase()),
              )
              .map((type) => {
                const Icon = icons[type]
                return (
                  <button
                    type="button"
                    key={type}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/workflow-node', type)
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    onClick={() =>
                      useEditorStore.getState().add(
                        type,
                        screenToFlowPosition({
                          x: Math.round(window.innerWidth / 2),
                          y: Math.round(window.innerHeight / 2),
                        }),
                      )
                    }
                    className="flex w-full items-center gap-2.5 rounded-lg border bg-card p-2.5 text-left hover:border-primary hover:bg-muted/40"
                  >
                    <Icon size={19} className="shrink-0 text-primary" />
                    <span>
                      <span className="block text-sm font-medium">{palette[type].label}</span>
                      <span className="block text-[11px] text-muted-foreground">
                        {palette[type].description}
                      </span>
                    </span>
                  </button>
                )
              })}
          </div>
        </div>
      ))}
    </section>
  )
}
