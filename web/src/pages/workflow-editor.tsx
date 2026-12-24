import { runs } from '../api/runs.ts'
import { workflows } from '../api/client.ts'
import { newWorkflowId, exportDocument } from '../lib/import-export.ts'
import { useEffect, useState } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Save, Play } from 'lucide-react'
import { validateDocument, emptyDocument } from '../../../studio/document.ts'
import { Button } from '../components/ui/button.tsx'
import { ReactFlowProvider, WorkflowCanvas } from '../components/workflow/workflow-canvas.tsx'
import { NodePalette } from '../components/workflow/node-palette.tsx'
import { PropertyPanel } from '../components/workflow/property-panel.tsx'
import { useEditorStore } from '../stores/editor-store.ts'

export function WorkflowEditor() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(false),
    [loadError, setLoadError] = useState('')
  const load = useEditorStore((s) => s.load),
    name = useEditorStore((s) => s.name),
    dirty = useEditorStore((s) => s.dirty),
    error = useEditorStore((s) => s.error)
  useEffect(() => {
    const abort = new AbortController()
    setLoading(true)
    setLoadError('')
    if (id === 'new' || !id) {
      load(emptyDocument(newWorkflowId()))
      setLoading(false)
    } else
      workflows
        .get(id, abort.signal)
        .then((doc) => {
          if (!abort.signal.aborted) {
            load(doc)
            setLoading(false)
          }
        })
        .catch((e) => {
          if (!abort.signal.aborted) {
            setLoadError(e instanceof Error ? e.message : '加载失败')
            setLoading(false)
          }
        })
    return () => abort.abort()
  }, [id, load])
  const save = async () => {
    setSaving(true)
    try {
      const doc = await workflows.save(useEditorStore.getState().document())
      load(doc)
      useEditorStore.getState().setError('保存成功')
      if (id === 'new') navigate('/workflows/' + doc.definition.id, { replace: true })
    } catch (e) {
      useEditorStore.getState().setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }
  const startRun = async () => {
    setSaving(true)
    try {
      const current = useEditorStore.getState()
      const doc =
        current.dirty || current.version === 0
          ? await workflows.save(current.document())
          : current.document()
      const run = await runs.start(doc.definition.id, doc.version)
      navigate('/runs/' + run.id)
    } catch (e) {
      useEditorStore.getState().setError(e instanceof Error ? e.message : '启动失败')
    } finally {
      setSaving(false)
    }
  }
  const validate = () => {
    try {
      validateDocument(useEditorStore.getState().document())
      useEditorStore.getState().setError('校验通过')
    } catch (e) {
      useEditorStore.getState().setError(e instanceof Error ? e.message : '校验失败')
    }
  }
  if (loading || loadError)
    return (
      <div className="p-8 text-sm">
        {loadError || '加载工作流…'}{' '}
        <Link className="text-primary" to="/">
          返回列表
        </Link>
      </div>
    )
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
            <Button
              size="sm"
              variant="outline"
              onClick={() => exportDocument(useEditorStore.getState().document())}
            >
              导出
            </Button>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void save()}>
              <Save size={15} />
              保存
            </Button>
            <Button size="sm" disabled={saving} onClick={() => void startRun()}>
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
