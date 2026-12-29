import { useEffect, useState, lazy, Suspense } from 'react'
import { workflows } from '../../api/client.ts'
import { Button } from '../ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog.tsx'
import type { ParsedDocument } from '../../../../studio/document.ts'
const DraftPreview = lazy(() => import('./draft-preview.tsx'))
export function TemplateDialog({
  open,
  onOpenChange,
  onCreated,
  initialTemplate,
}: {
  initialTemplate?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (doc: ParsedDocument) => void
}) {
  const [templates, setTemplates] = useState<
    { id: string; title: string; description: string; nodeCount: number }[]
  >([])
  const [draft, setDraft] = useState<ParsedDocument | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    if (open) {
      setDraft(null)
      setError('')
      if (initialTemplate) void preview(initialTemplate)
      void workflows
        .templates()
        .then(setTemplates)
        .catch((e) => setError(String(e)))
    }
  }, [open, initialTemplate])
  const preview = async (id: string) => {
    setBusy(true)
    setError('')
    try {
      setDraft(await workflows.template(id))
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  const copy = async () => {
    if (!draft) return
    setBusy(true)
    try {
      const doc = await workflows.save(draft)
      onCreated(doc)
      onOpenChange(false)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogTitle>内置正式模板</DialogTitle>
        <DialogDescription>
          模板独立于用户工作流，预览不会保存或执行。真实 AI 节点需要服务端模型。
        </DialogDescription>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        {draft ? (
          <>
            <div className="h-[min(40vh,400px)] min-h-56 border rounded">
              <Suspense fallback={<p className="p-3 text-xs">正在加载预览…</p>}>
                <DraftPreview document={draft} />
              </Suspense>
            </div>
            <p>
              {draft.name} · {draft.definition.nodes.length} 节点
            </p>
          </>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {templates.map((t) => (
              <button
                key={t.id}
                className="border rounded p-3 text-left hover:border-primary"
                disabled={busy}
                onClick={() => void preview(t.id)}
              >
                <strong>{t.title}</strong>
                <p className="text-xs text-muted-foreground">{t.description}</p>
                <span className="text-xs">{t.nodeCount} 节点 · 预览</span>
              </button>
            ))}
          </div>
        )}
        <DialogFooter>
          {draft && (
            <>
              <Button variant="outline" onClick={() => setDraft(null)}>
                返回模板列表
              </Button>
              <Button disabled={busy} onClick={() => void copy()}>
                创建副本
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
