import { useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Save, Play } from 'lucide-react'
import { validateDocument, emptyDocument } from '../../../studio/document.ts'
import { Button } from '../components/ui/button.tsx'
import { ReactFlowProvider, WorkflowCanvas } from '../components/workflow/workflow-canvas.tsx'
import { NodePalette } from '../components/workflow/node-palette.tsx'
import { PropertyPanel } from '../components/workflow/property-panel.tsx'
import { useEditorStore } from '../stores/editor-store.ts'

export function WorkflowEditor() {
  const { id } = useParams()
  const load = useEditorStore((s) => s.load),
    name = useEditorStore((s) => s.name),
    dirty = useEditorStore((s) => s.dirty),
    error = useEditorStore((s) => s.error)
  useEffect(() => {
    load(emptyDocument(id === 'new' || !id ? 'w' + crypto.randomUUID().replaceAll('-', '') : id))
  }, [id, load])
  const validate = () => {
    try {
      validateDocument(useEditorStore.getState().document())
      useEditorStore.getState().setError('校验通过')
    } catch (e) {
      useEditorStore.getState().setError(e instanceof Error ? e.message : '校验失败')
    }
  }
  return (
    <ReactFlowProvider>
      <div className="flex h-full flex-col">
        <div className="flex h-14 shrink-0 items-center gap-3 border-b bg-card px-4">
          <Link to="/" aria-label="返回工作流">
            <ArrowLeft size={19} />
          </Link>
          <input
            aria-label="工作流名称"
            value={name}
            onChange={(e) => useEditorStore.getState().rename(e.target.value)}
            className="w-52 rounded-md border px-2 py-1.5 text-sm font-medium"
          />
          {dirty && <span className="text-xs text-amber-600">未保存</span>}
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={validate}>
              <CheckCircle2 size={15} />
              校验
            </Button>
            <Button size="sm" variant="outline" disabled>
              <Save size={15} />
              保存
            </Button>
            <Button size="sm" disabled>
              <Play size={15} />
              运行
            </Button>
          </div>
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-[220px_minmax(0,1fr)_280px]">
          <div className="overflow-hidden border-r bg-card">
            <NodePalette />
          </div>
          <div className="relative min-w-0 bg-background">
            <WorkflowCanvas />
            {error && (
              <div
                role="status"
                className="absolute bottom-4 left-4 max-w-[80%] rounded-md border bg-card px-4 py-2 text-xs shadow"
              >
                {error}
              </div>
            )}
          </div>
          <div className="overflow-hidden border-l bg-card">
            <PropertyPanel />
          </div>
        </div>
      </div>
    </ReactFlowProvider>
  )
}
