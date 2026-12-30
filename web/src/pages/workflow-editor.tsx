import { Tabs, TabsList, TabsTrigger, TabsContent } from '../components/ui/tabs.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu.tsx'
import { SelectField, SelectOption } from '../components/ui/select-field.tsx'
import { Input } from '../components/ui/input.tsx'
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
  MoreHorizontal,
} from 'lucide-react'
import type { JsonValue } from '../../../src/types.ts'
import { TaskInputDialog } from '../components/workflow/task-input-dialog.tsx'
import { runs } from '../api/runs.ts'
import { workflows } from '../api/client.ts'
import { newWorkflowId, exportDocument } from '../lib/import-export.ts'
import { useEffect, useState, useRef } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Save, Play } from 'lucide-react'
import { requiresArticleInput } from '../../../studio/agent.ts'
import { validateDocument, emptyDocument } from '../../../studio/document.ts'
import { Button } from '../components/ui/button.tsx'
import { ReactFlowProvider, WorkflowCanvas } from '../components/workflow/workflow-canvas.tsx'
import { NodePalette } from '../components/workflow/node-palette.tsx'
import { PropertyPanel } from '../components/workflow/property-panel.tsx'
import { useEditorStore } from '../stores/editor-store.ts'

function EditorContent() {
  const canvasRef = useRef<HTMLDivElement>(null)
  const [left, setLeft] = useState(() => window.innerWidth >= 768),
    [right, setRight] = useState(() => window.innerWidth >= 1024),
    [runInput, setRunInput] = useState(false)
  const undoCount = useEditorStore((s) => s.past.length),
    redoCount = useEditorStore((s) => s.future.length)
  const [navConfirm, setNavConfirm] = useState(false)
  const [activeTab, setActiveTab] = useState<'edit' | 'runs'>('edit')
  const [moreOpen, setMoreOpen] = useState(false)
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
  // 属性面板的本地草稿在 blur 提交；非法草稿不能被旧合法快照悄悄覆盖。
  const checkPropertyDraft = () => {
    const invalid = document.querySelector<HTMLElement>(
      '[data-node-properties] [aria-invalid="true"]',
    )
    if (!invalid) return true
    const details = invalid.closest('details')
    if (details) details.open = true
    invalid.focus()
    useEditorStore.getState().setError('请修正无效配置，未保存或启动工作流')
    return false
  }
  const save = async () => {
    if (!checkPropertyDraft()) return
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
  const startRun = async (input: JsonValue) => {
    if (!checkPropertyDraft()) throw Error('请修正无效配置')
    setSaving(true)
    try {
      const current = useEditorStore.getState()
      const doc =
        current.dirty || current.version === 0
          ? await workflows.save(current.document())
          : current.document()
      if (current.dirty || current.version === 0) useEditorStore.getState().markSaved(doc)
      const run = await runs.start(doc.definition.id, doc.version, input)
      navigate('/runs/' + run.id)
    } finally {
      setSaving(false)
    }
  }
  const validate = () => {
    if (!checkPropertyDraft()) return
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
          window.innerWidth < 768 ? { top: 60, bottom: 55, left: 16, right: 16 } : '8%',
        ),
      )
  }
  if (loading || loadError)
    return (
      <div className="p-8 text-sm">
        {loadError || '加载工作流…'}{' '}
        <Link className="text-primary" to="/workflows">
          返回列表
        </Link>
      </div>
    )
  return (
    <Tabs
      value={activeTab}
      onValueChange={(value) => setActiveTab(value as typeof activeTab)}
      activationMode="manual"
      className="h-full gap-0"
    >
      <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-3 border-b bg-card px-4 py-2">
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          onClick={() => (dirty ? setNavConfirm(true) : navigate('/workflows'))}
          aria-label="返回工作流"
        >
          <ArrowLeft size={16} />
        </Button>
        <Input
          aria-label="工作流名称"
          value={name}
          onChange={(e) => useEditorStore.getState().rename(e.target.value)}
          className="min-w-0 flex-1 rounded-md border-transparent bg-transparent! px-1 py-1.5 text-base shadow-none font-semibold hover:border-border focus:border-border sm:max-w-lg"
        />
        <span className="ml-auto hidden text-xs text-muted-foreground sm:block">
          {saving ? '保存中…' : dirty ? '未保存' : '已保存'}
        </span>
        <Button
          size="sm"
          variant={dirty ? 'outline' : 'default'}
          disabled={saving}
          onClick={() => {
            if (checkPropertyDraft()) setRunInput(true)
          }}
        >
          <Play size={15} /> 运行
        </Button>
        <Button
          size="sm"
          variant={dirty ? 'default' : 'outline'}
          disabled={saving}
          onClick={() => void save()}
        >
          <Save size={15} /> 保存
        </Button>
        <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="outline" aria-label="更多操作">
              <MoreHorizontal size={18} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={validate}>
              <CheckCircle2 size={15} /> 校验
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => exportDocument(useEditorStore.getState().document())}>
              导出
            </DropdownMenuItem>
            <DropdownMenuItem
              aria-label="复制节点"
              onSelect={() => useEditorStore.getState().copy()}
            >
              <Copy size={16} /> 复制节点
            </DropdownMenuItem>
            <DropdownMenuItem
              aria-label="粘贴节点"
              onSelect={() => useEditorStore.getState().paste()}
            >
              <Clipboard size={16} /> 粘贴节点
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-1 border-b bg-card px-3">
        <TabsList
          variant="line"
          className="h-auto self-stretch rounded-none px-0 py-0"
          aria-label="工作流视图"
        >
          <TabsTrigger value="edit" className="h-9 rounded-none px-4 text-xs">
            编辑
          </TabsTrigger>
          <TabsTrigger value="runs" className="h-9 rounded-none px-4 text-xs">
            运行记录
          </TabsTrigger>
        </TabsList>
        {activeTab === 'edit' && (
          <div className="flex flex-wrap items-center gap-1 py-1">
            <Button
              title="撤销 (Ctrl+Z)"
              aria-label="撤销"
              variant="ghost"
              size="icon-sm"
              disabled={!undoCount}
              onClick={() => useEditorStore.getState().undo()}
            >
              <Undo2 size={15} />
            </Button>
            <Button
              title="重做 (Ctrl+Shift+Z)"
              aria-label="重做"
              variant="ghost"
              size="icon-sm"
              disabled={!redoCount}
              onClick={() => useEditorStore.getState().redo()}
            >
              <Redo2 size={15} />
            </Button>
            <label className="flex items-center gap-1 text-xs">
              <LayoutGrid size={14} />
              <SelectField
                aria-label="自动布局"
                size="sm"
                className="text-xs"
                value=""
                onValueChange={(selectedValue) => {
                  if (selectedValue === 'LR' || selectedValue === 'TB') autoLayout(selectedValue)
                }}
              >
                <SelectOption value="">自动布局</SelectOption>
                <SelectOption value="LR">从左向右</SelectOption>
                <SelectOption value="TB">从上向下</SelectOption>
              </SelectField>
            </label>
            <SelectField
              aria-label="布局间距"
              title="布局间距"
              value={spacing}
              onValueChange={(selectedValue) => setSpacing(selectedValue)}
              size="sm"
              className="text-xs"
            >
              <SelectOption value="compact">紧凑</SelectOption>
              <SelectOption value="normal">标准</SelectOption>
              <SelectOption value="wide">宽松</SelectOption>
            </SelectField>
            <Button
              aria-label="切换节点面板"
              title="切换节点面板"
              variant="ghost"
              size="icon-sm"
              onClick={() => setLeft((v) => !v)}
            >
              <PanelLeftClose size={15} />
            </Button>
            <Button
              aria-label="切换属性面板"
              title="切换属性面板"
              variant="ghost"
              size="icon-sm"
              onClick={() => setRight((v) => !v)}
            >
              <PanelRightClose size={15} />
            </Button>
          </div>
        )}
      </div>
      <TabsContent value={activeTab} className="flex min-h-0 flex-1 flex-col">
        {activeTab === 'edit' ? (
          <div className="min-h-0 flex-1">
            <Group orientation="horizontal">
              {left && (
                <>
                  <Panel id="palette" defaultSize="180px" minSize="145px" maxSize="300px">
                    <div className="h-full overflow-hidden bg-card">
                      <NodePalette />
                    </div>
                  </Panel>
                  <Separator className="w-px bg-border hover:bg-ring/40" />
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
                  <Separator className="w-px bg-border hover:bg-ring/40" />
                  <Panel id="properties" defaultSize="330px" minSize="240px" maxSize="480px">
                    <div className="h-full overflow-hidden bg-card">
                      <PropertyPanel onClose={() => setRight(false)} />
                    </div>
                  </Panel>
                </>
              )}
            </Group>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto bg-card">
            <EditorRecentRun workflowId={editingId} />
          </div>
        )}
      </TabsContent>
      {runInput && (
        <TaskInputDialog
          title={name}
          webpage={useEditorStore
            .getState()
            .nodes.some((node) => requiresArticleInput(node.data.definition))}
          allowManual={useEditorStore
            .getState()
            .nodes.some((n) => n.data.definition.executor === 'read-webpage')}
          open={runInput}
          onOpenChange={setRunInput}
          onRun={startRun}
          initialJson={
            !useEditorStore
              .getState()
              .nodes.some((n) => ['agent', 'read-webpage'].includes(n.data.meta.type))
          }
        />
      )}
      <Dialog open={navConfirm} onOpenChange={setNavConfirm}>
        <DialogContent showCloseButton={false}>
          <DialogTitle>有未保存的更改</DialogTitle>
          <DialogDescription>离开前可继续编辑并保存。</DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNavConfirm(false)}>
              继续编辑
            </Button>
            <Button variant="destructive" onClick={() => navigate('/workflows')}>
              放弃更改
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}

export function WorkflowEditor() {
  return (
    <ReactFlowProvider>
      <EditorContent />
    </ReactFlowProvider>
  )
}
