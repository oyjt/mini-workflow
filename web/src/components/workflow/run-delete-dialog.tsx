import { Checkbox } from '../ui/checkbox.tsx'
import { useEffect, useState } from 'react'
import { runs, type DeletePreview } from '../../api/runs.ts'
import { Button } from '../ui/button.tsx'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '../ui/alert-dialog.tsx'
import { RunStatusLabel } from './run-summary.tsx'
import type { WorkflowRun } from '../../../../src/types.ts'

/** 先展示完整谱系，显式确认扩展选择；删除接口仍原子验证。 */
export function RunDeleteDialog({
  ids,
  onClose,
  onDeleted,
  onError,
}: {
  ids: string[]
  onClose: () => void
  onDeleted: (ids: string[]) => void | Promise<void>
  onError: (message: string) => void
}) {
  const [preview, setPreview] = useState<DeletePreview | null>(null)
  const [include, setInclude] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const key = ids.join(',')
  useEffect(() => {
    let current = true
    setPreview(null)
    setInclude(false)
    setError('')
    if (key)
      void runs
        .deletePreview(key.split(','))
        .then((value) => {
          if (current) setPreview(value)
        })
        .catch((error) => {
          if (current) {
            const message = error instanceof Error ? error.message : '删除检查失败'
            setError(message)
            onError(message)
          }
        })
    return () => {
      current = false
    }
  }, [key, onError])
  const extra = preview?.records.filter((x) => !ids.includes(x.id)) ?? []
  const selected = preview?.records.map((x) => x.id) ?? ids
  const canRemove = preview?.allowed && (!extra.length || include)
  return (
    <AlertDialog
      open={ids.length > 0}
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>
          删除 {preview?.records.length ?? ids.length} 条运行记录？
        </AlertDialogTitle>
        <AlertDialogDescription>
          对应节点、尝试、事件与冻结产物将被删除，无法撤销。已保存工作流不受影响。
        </AlertDialogDescription>
        {preview ? (
          <div className="space-y-2">
            <ul className="max-h-56 overflow-auto divide-y rounded border text-xs">
              {preview.records.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-2 p-2">
                  <span className="font-mono">{item.id.slice(0, 8)}</span>
                  <span>{item.round === 0 ? '原始运行' : '返工第 ' + item.round + ' 轮'}</span>
                  <RunStatusLabel status={item.status as WorkflowRun['status']} />
                  <span className="ml-auto">{item.allowed ? '可清理' : '不可清理'}</span>
                </li>
              ))}
            </ul>
            {extra.length > 0 && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={include}
                  onCheckedChange={(checked) => setInclude(checked === true)}
                />{' '}
                一并选择完整返工谱系（另 {extra.length} 条）
              </label>
            )}
            {!preview.allowed && (
              <p role="alert" className="text-xs text-destructive">
                谱系中有未结束、收尾中或待核实的运行，不能删除；请刷新后重试。
              </p>
            )}
          </div>
        ) : !error ? (
          <p className="text-xs text-muted-foreground">正在检查完整返工谱系…</p>
        ) : null}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={busy || !canRemove}
            onClick={async () => {
              setBusy(true)
              setError('')
              try {
                await runs.remove(selected)
                await onDeleted(selected)
              } catch (e) {
                const message = e instanceof Error ? e.message : '删除失败'
                setError(message)
                onError(message)
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy ? '删除中…' : '确认删除'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
