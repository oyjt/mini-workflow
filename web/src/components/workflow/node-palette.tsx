import { Button } from '../ui/button.tsx'
import { Input } from '../ui/input.tsx'
import { useState } from 'react'
import { Search } from 'lucide-react'
import { useReactFlow } from '@xyflow/react'
import { palette, type StudioNodeType } from '../../../../studio/document.ts'
import { icons } from '../../nodes/registry.tsx'
import { useEditorStore } from '../../stores/editor-store.ts'
export function NodePalette() {
  const [search, setSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const groups: { label: string; types: Exclude<StudioNodeType, 'demo-agent'>[] }[] = [
    { label: '基础', types: ['start', 'end', 'task'] },
    { label: 'AI', types: ['agent', 'verify'] },
    { label: '工具', types: ['read-webpage', 'script', 'condition', 'approval'] },
  ]
  const { screenToFlowPosition } = useReactFlow()
  return (
    <section className="h-full overflow-auto p-3">
      <header className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">节点</h2>
        <Button
          variant="ghost"
          size="icon-xs"
          type="button"
          aria-label="搜索节点"
          aria-expanded={searchOpen}
          className="rounded p-1 hover:bg-muted"
          onClick={() => setSearchOpen((open) => !open)}
        >
          <Search size={15} />
        </Button>
      </header>
      {searchOpen && (
        <Input
          aria-label="搜索节点"
          placeholder="搜索节点"
          className="mt-2 w-full rounded-md border px-2 py-1.5 text-xs"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      {groups.map((group) => (
        <div key={group.label} className="mt-4">
          <h3 className="mb-2 text-[11px] font-semibold text-muted-foreground">{group.label}</h3>
          <div className="space-y-2">
            {group.types
              .filter((type) =>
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
                    className="flex w-full items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-left text-xs hover:border-foreground/30 hover:bg-muted/40"
                    title={palette[type].description}
                  >
                    <Icon
                      size={15}
                      className={
                        'shrink-0 ' +
                        {
                          start: 'text-emerald-700 dark:text-emerald-400',
                          end: 'text-muted-foreground',
                          agent: 'text-primary',
                          verify: 'text-emerald-700 dark:text-emerald-400',
                          'read-webpage': 'text-blue-700 dark:text-blue-300',
                          approval: 'text-amber-700 dark:text-amber-400',
                          task: 'text-muted-foreground',
                          script: 'text-muted-foreground',
                          condition: 'text-muted-foreground',
                        }[type]
                      }
                    />
                    <span className="font-medium">{palette[type].label}</span>
                  </button>
                )
              })}
          </div>
        </div>
      ))}
    </section>
  )
}
