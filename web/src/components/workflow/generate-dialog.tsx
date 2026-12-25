import { useState, useEffect } from 'react'
import { Sparkles, LoaderCircle } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog.tsx'
import { Button } from '../ui/button.tsx'
import { workflows } from '../../api/client.ts'
import type { ParsedDocument } from '../../../../studio/document.ts'

const suggestions = [
  '建立一个软件开发工作流，包括需求分析、技术设计、任务规划、前后端并行、审查、测试、人工审批和交付。',
  '建立一个知识收集工作流：输入公开文章链接，阅读正文，整理关键观点、数据、来源与局限。',
]

export function GenerateDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (value: boolean) => void
  onCreated: (document: ParsedDocument) => void
}) {
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (open)
      void workflows
        .aiStatus()
        .then((s) => setConfigured(s.configured))
        .catch(() => setConfigured(false))
  }, [open])
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const draft = await workflows.generate(prompt)
      const doc = await workflows.save(draft)
      onOpenChange(false)
      onCreated(doc)
    } catch (e) {
      setError(e instanceof Error ? e.message : '生成失败')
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
        <DialogTitle className="flex items-center gap-2">
          <Sparkles size={20} className="text-primary" /> AI 生成工作流
        </DialogTitle>
        <DialogDescription>
          描述想要的流程，AI 生成合法 DAG 并保存为可编辑的工作流；生成不会运行任何节点。
        </DialogDescription>
        <div className="flex flex-col gap-2">
          {suggestions.map((suggestion, i) => (
            <button
              type="button"
              key={suggestion}
              disabled={busy}
              onClick={() => setPrompt(suggestion)}
              className="rounded-lg border p-2.5 text-left text-xs hover:border-primary"
            >
              <span className="font-semibold">{i === 0 ? '软件开发' : '知识收集'}</span>
              <span className="mt-1 block text-muted-foreground">{suggestion}</span>
            </button>
          ))}
        </div>
        <textarea
          aria-label="工作流描述"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={busy}
          className="min-h-32 w-full rounded-lg border bg-background p-3 text-sm"
          placeholder="描述步骤、并行关系、人工审批或预期产物…"
          maxLength={8000}
        />
        {configured === false && (
          <p className="rounded-md bg-muted p-3 text-xs text-muted-foreground">
            未配置模型。请在项目 .env 中设置 AI_MODEL 与 AI_BASE_URL / AI_API_KEY（或
            AI_GATEWAY_API_KEY），然后重新启动服务。
          </p>
        )}
        {error && (
          <div role="alert" className="text-sm text-destructive">
            {error}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            disabled={busy || configured !== true || prompt.trim().length < 5}
            onClick={() => void submit()}
          >
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />}
            {busy ? '生成与校验中…' : '生成并保存'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
