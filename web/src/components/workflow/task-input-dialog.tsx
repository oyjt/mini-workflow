import { useState } from 'react'
import { z } from 'zod'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog.tsx'
import { Button } from '../ui/button.tsx'
import type { JsonValue } from '../../../../src/types.ts'

/** 自然语言、网页地址与 JSON 共用同一个运行入口。 */
export function TaskInputDialog({
  title,
  open,
  onOpenChange,
  onRun,
  initialJson = false,
}: {
  title: string
  open: boolean
  onOpenChange: (value: boolean) => void
  onRun: (input: JsonValue) => Promise<void>
  initialJson?: boolean
}) {
  const [mode, setMode] = useState<'text' | 'json'>(initialJson ? 'json' : 'text')
  const [text, setText] = useState(initialJson ? 'null' : '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setError('')
    setBusy(true)
    try {
      const input = mode === 'json' ? z.json().parse(JSON.parse(text)) : text.trim() || null
      await onRun(input)
      onOpenChange(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : '启动失败')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) onOpenChange(value)
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogTitle>运行 · {title}</DialogTitle>
        <DialogDescription>
          输入任务描述、文章链接或 JSON，工作流将按保存版本执行并记录结果。
        </DialogDescription>
        <div className="flex gap-1 rounded-lg bg-muted p-1">
          {(['text', 'json'] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => {
                setMode(item)
                setText(item === 'json' ? 'null' : '')
                setError('')
              }}
              className={
                'flex-1 rounded-md px-3 py-1.5 text-sm ' +
                (mode === item ? 'bg-card font-medium shadow-sm' : 'text-muted-foreground')
              }
            >
              {item === 'text' ? '任务 / 链接' : 'JSON 输入'}
            </button>
          ))}
        </div>
        <textarea
          className={
            'h-36 w-full rounded-md border bg-background p-3 text-sm ' +
            (mode === 'json' ? 'font-mono' : '')
          }
          aria-label="工作流输入"
          placeholder="例如：总结 https://example.com/article 或设计一个网站"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {error && (
          <div role="alert" className="text-sm text-destructive">
            {error}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button disabled={busy} onClick={() => void submit()}>
            {busy ? '正在启动…' : '开始执行'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
