import { EditorRecentRun } from '../components/workflow/editor-recent-run.tsx'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../components/ui/dialog.tsx'
import { useKeyboardShortcuts } from '../hooks/use-keyboard-shortcuts.ts'
import { getNodesBounds, getViewportForBounds } from '@xyflow/react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import {
  Undo2,
  Redo2,
  Copy,
  Clipboard,
  PanelLeftClose,
  PanelRightClose,
  LayoutGrid,
} from 'lucide-react'
import { z } from 'zod'
import { runs } from '../api/runs.ts'
import { workflows } from '../api/client.ts'
import { newWorkflowId, exportDocument } from '../lib/import-export.ts'
import { useEffect, useState, useRef } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Save, Play } from 'lucide-react'
import { validateDocument, emptyDocument } from '../../../studio/document.ts'
import { Button } from '../components/ui/button.tsx'
import { ReactFlowProvider, WorkflowCanvas } from '../components/workflow/workflow-canvas.tsx'
import { NodePalette } from '../components/workflow/node-palette.tsx'
import { PropertyPanel } from '../components/workflow/property-panel.tsx'
import { useEditorStore } from '../stores/editor-store.ts'

function EditorContent() {
  const canvasRef = useRef<HTMLDivElement>(null)
  const [left, setLeft] = useState(true),
    [right, setRight] = useState(true),
    [runInput, setRunInput] = useState(false),
    [inputText, setInputText] = useState('null')
  const undoCount = useEditorStore((s) => s.past.length),
    redoCount = useEditorStore((s) => s.future.length)
  const [navConfirm, setNavConfirm] = useState(false)
  const [showLogs, setShowLogs] = useState(false)
  const [spacing, setSpacing] = useState('compact')
  const editingId = useEditorStore((s) => s.id)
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
      useEditorStore.getState().markSaved(doc)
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
      const input = z.json().parse(JSON.parse(inputText))
      const current = useEditorStore.getState()
      const doc =
        current.dirty || current.version === 0
          ? await workflows.save(current.document())
          : current.document()
      if (current.dirty || current.version === 0) useEditorStore.getState().markSaved(doc)
      const run = await runs.start(doc.definition.id, doc.version, input)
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
  useKeyboardShortcuts(() => void save())
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (useEditorStore.getState().dirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', before)
    return () => window.removeEventListener('beforeunload', before)
  }, [])
  const autoLayout = (direction: 'LR' | 'TB') => {
    useEditorStore
      .getState()
      .layout(
        direction,
        spacing === 'compact'
          ? { node: 48, rank: 58 }
          : spacing === 'wide'
            ? { node: 100, rank: 150 }
            : { node: 65, rank: 100 },
      )
    const bounds = canvasRef.current?.getBoundingClientRect()
    const store = useEditorStore.getState()
    if (bounds && store.nodes.length)
      store.setViewport(
        getViewportForBounds(
          getNodesBounds(store.nodes),
          bounds.width,
          bounds.height,
          0.1,
          1.2,
          0.12,
        ),
      )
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
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b bg-card px-4">
        <button
          type="button"
          onClick={() => (dirty ? setNavConfirm(true) : navigate('/'))}
          aria-label="返回工作流"
        >
          <ArrowLeft size={19} />
        </button>
        <input
          aria-label="工作流名称"
          value={name}
          onChange={(e) => useEditorStore.getState().rename(e.target.value)}
          className="w-52 rounded-md border px-2 py-1.5 text-sm font-medium"
        />
        {dirty && <span className="text-xs text-amber-600">未保存</span>}
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            title="撤销 (Ctrl+Z)"
            aria-label="撤销"
            variant="ghost"
            size="icon-sm"
            disabled={!undoCount}
            onClick={() => useEditorStore.getState().undo()}
          >
            <Undo2 size={16} />
          </Button>
          <Button
            title="重做 (Ctrl+Shift+Z)"
            aria-label="重做"
            variant="ghost"
            size="icon-sm"
            disabled={!redoCount}
            onClick={() => useEditorStore.getState().redo()}
          >
            <Redo2 size={16} />
          </Button>
          <Button
            title="复制选中节点"
            aria-label="复制节点"
            variant="ghost"
            size="icon-sm"
            onClick={() => useEditorStore.getState().copy()}
          >
            <Copy size={16} />
          </Button>
          <Button
            title="粘贴节点"
            aria-label="粘贴节点"
            variant="ghost"
            size="icon-sm"
            onClick={() => useEditorStore.getState().paste()}
          >
            <Clipboard size={16} />
          </Button>
          <label className="flex items-center gap-1 text-xs">
            <LayoutGrid size={14} />
            <select
              aria-label="自动布局"
              className="rounded-md border p-1.5 text-xs"
              value=""
              onChange={(e) => {
                if (e.target.value === 'LR' || e.target.value === 'TB') autoLayout(e.target.value)
              }}
            >
              <option value="">自动布局</option>
              <option value="LR">从左向右</option>
              <option value="TB">从上向下</option>
            </select>
          </label>
          <select
            aria-label="布局间距"
            title="布局间距"
            value={spacing}
            onChange={(e) => setSpacing(e.target.value)}
            className="rounded-md border p-1.5 text-xs"
          >
            <option value="compact">紧凑</option>
            <option value="normal">标准</option>
            <option value="wide">宽松</option>
          </select>
          <Button
            aria-label="切换节点面板"
            title="切换节点面板"
            variant="ghost"
            size="icon-sm"
            onClick={() => setLeft((v) => !v)}
          >
            <PanelLeftClose size={16} />
          </Button>
          <Button
            aria-label="切换属性面板"
            title="切换属性面板"
            variant="ghost"
            size="icon-sm"
            onClick={() => setRight((v) => !v)}
          >
            <PanelRightClose size={16} />
          </Button>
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
          <Button size="sm" disabled={saving} onClick={() => setRunInput(true)}>
            <Play size={15} />
            运行
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        <Group orientation="horizontal">
          {left && (
            <>
              <Panel id="palette" defaultSize="220px" minSize="160px" maxSize="360px">
                <div className="h-full overflow-hidden bg-card">
                  <NodePalette />
                </div>
              </Panel>
              <Separator className="w-1 bg-border hover:bg-primary/40" />
            </>
          )}
          <Panel id="canvas" minSize="240px">
            <div ref={canvasRef} className="relative h-full min-w-0 bg-background">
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
          </Panel>
          {right && (
            <>
              <Separator className="w-1 bg-border hover:bg-primary/40" />
              <Panel id="properties" defaultSize="300px" minSize="220px" maxSize="480px">
                <div className="h-full overflow-hidden bg-card">
                  <PropertyPanel />
                </div>
              </Panel>
            </>
          )}
        </Group>
      </div>
      <div className="shrink-0 border-t bg-card">
        <div className="flex h-9 items-center justify-between px-3 text-xs">
          <span className="font-medium">执行日志 / 输出</span>
          <Button variant="ghost" size="sm" onClick={() => setShowLogs((v) => !v)}>
            {showLogs ? '折叠' : '展开'}
          </Button>
        </div>
        {showLogs && (
          <div className="h-40 border-t">
            <EditorRecentRun workflowId={editingId} />
          </div>
        )}
      </div>
      <Dialog open={runInput} onOpenChange={setRunInput}>
        <DialogContent showCloseButton={false}>
          <DialogTitle>运行工作流</DialogTitle>
          <DialogDescription>保存当前版本并创建独立运行快照。输入为 JSON。</DialogDescription>
          <textarea
            className="h-36 w-full rounded border p-3 font-mono text-sm"
            aria-label="工作流输入"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRunInput(false)}>
              取消
            </Button>
            <Button
              disabled={saving}
              onClick={() => {
                setRunInput(false)
                void startRun()
              }}
            >
              开始执行
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={navConfirm} onOpenChange={setNavConfirm}>
        <DialogContent showCloseButton={false}>
          <DialogTitle>有未保存的更改</DialogTitle>
          <DialogDescription>离开前可继续编辑并保存。</DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNavConfirm(false)}>
              继续编辑
            </Button>
            <Button variant="destructive" onClick={() => navigate('/')}>
              放弃更改
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export function WorkflowEditor() {
  return (
    <ReactFlowProvider>
      <EditorContent />
    </ReactFlowProvider>
  )
}
