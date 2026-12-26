import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Copy, Eye, MoreHorizontal, Play, Trash2 } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import type { RunSummary } from '../../../../studio/run-summary.ts'
import { documentSchema } from '../../../../studio/document.ts'
import { runs } from '../../api/runs.ts'
import { workflows } from '../../api/client.ts'
import { copyDocument } from '../../lib/import-export.ts'
import { runDocument } from '../../lib/run-view.ts'
import { Button } from '../ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../ui/dialog.tsx'

export function RunActions({
  run,
  onDelete,
  onError,
}: {
  run: RunSummary
  onDelete?: () => void
  onError: (message: string) => void
}) {
  const navigate = useNavigate()
  const [repeat, setRepeat] = useState(false)
  const [busy, setBusy] = useState(false)
  const commandClass =
    'flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-50'
  const execute = async (action: 'copy' | 'repeat') => {
    setBusy(true)
    try {
      const snapshot = await runs.get(run.id)
      if (action === 'copy') {
        const doc = await workflows.save(copyDocument(runDocument(snapshot)))
        navigate('/workflows/' + doc.definition.id)
      } else {
        const next = await runs.startDraft(
          documentSchema.parse(runDocument(snapshot)),
          snapshot.input,
        )
        navigate('/runs/' + next.id)
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : '操作失败')
    } finally {
      setBusy(false)
      setRepeat(false)
    }
  }
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={'运行操作 ' + run.id.slice(0, 8)}
            disabled={busy}
          >
            <MoreHorizontal size={17} />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={5}
            className="z-50 min-w-36 rounded-lg border bg-card p-1 shadow-lg"
          >
            <DropdownMenu.Item asChild className={commandClass}>
              <Link to={'/runs/' + run.id}>
                <Eye size={15} /> 查看详情
              </Link>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={commandClass}
              disabled={!run.canDelete}
              onSelect={() => setRepeat(true)}
            >
              <Play size={15} /> 重新运行
            </DropdownMenu.Item>
            <DropdownMenu.Item className={commandClass} onSelect={() => void execute('copy')}>
              <Copy size={15} /> 复制工作流
            </DropdownMenu.Item>
            {onDelete && (
              <DropdownMenu.Item
                className={commandClass + ' text-destructive'}
                disabled={!run.canDelete}
                onSelect={onDelete}
              >
                <Trash2 size={15} /> 删除
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Dialog
        open={repeat}
        onOpenChange={(open) => {
          if (!busy) setRepeat(open)
        }}
      >
        <DialogContent>
          <DialogTitle>重新运行工作流？</DialogTitle>
          <DialogDescription>
            使用本次冻结的工作流定义和原始输入创建新运行。真实执行可能产生模型调用费用，旧记录不受影响。
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setRepeat(false)}>
              取消
            </Button>
            <Button disabled={busy} onClick={() => void execute('repeat')}>
              {busy ? '正在启动…' : '确认重新运行'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
