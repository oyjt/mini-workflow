import { Tabs, TabsList, TabsTrigger, TabsContent } from '../ui/tabs.tsx'
import { Textarea } from '../ui/textarea.tsx'
import { Input } from '../ui/input.tsx'
import { useState } from 'react'
import { z } from 'zod'
import {
  manualArticleSchema,
  MAX_ARTICLE_TEXT,
  hasArticleInput,
  isManualArticleInput,
} from '../../../../studio/web-input.ts'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog.tsx'
import { Button } from '../ui/button.tsx'
import type { JsonValue } from '../../../../src/types.ts'

/** 普通任务仅接收自然语言；网页可按实际权限提供网址或原文。 */
export function TaskInputDialog({
  title,
  open,
  onOpenChange,
  onRun,
  webpage = false,
  manualOnly = false,
  allowManual = true,
  initialUrl = '',
  initialTask = '',
}: {
  title: string
  open: boolean
  onOpenChange: (value: boolean) => void
  onRun: (input: JsonValue) => Promise<void>
  webpage?: boolean
  manualOnly?: boolean
  allowManual?: boolean
  initialUrl?: string
  initialTask?: string
}) {
  const [mode, setMode] = useState<'text' | 'manual'>(manualOnly ? 'manual' : 'text')
  const [text, setText] = useState('')
  const [article, setArticle] = useState('')
  const [sourceUrl, setSourceUrl] = useState(initialUrl)
  const [sourceTitle, setSourceTitle] = useState('')
  const [task, setTask] = useState(initialTask)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const updateText = (value: string) => {
    setText(value)
    setError('')
  }
  const ordinaryInput = (): JsonValue => {
    if (mode === 'manual') {
      return {
        source: 'manual',
        text: article,
        ...(sourceUrl.trim() ? { url: sourceUrl.trim() } : {}),
        ...(sourceTitle.trim() ? { title: sourceTitle.trim() } : {}),
        ...(task.trim() ? { task: task.trim() } : {}),
      }
    }
    return text.trim() || null
  }
  const submit = async () => {
    setError('')
    setBusy(true)
    try {
      let input = ordinaryInput()
      if (isManualArticleInput(input)) {
        const parsed = manualArticleSchema.safeParse(input)
        if (!parsed.success) throw Error('粘贴正文不能为空或超过 32,000 字符，请检查来源和任务信息')
        if (!allowManual)
          throw Error('此工作流需要 Tavily 公开来源；手动原文请使用首页网页分析模板。')
        input = z.json().parse(parsed.data)
      }
      if (webpage && !hasArticleInput(input))
        throw Error(
          allowManual
            ? '请输入一个公开 HTTP(S) 文章网址，或使用粘贴正文模式'
            : '请输入一个公开 HTTP(S) 文章网址',
        )
      await onRun(input)
      onOpenChange(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : '启动失败')
    } finally {
      setBusy(false)
    }
  }
  const normalFields =
    mode === 'manual' ? (
      <div className="space-y-3">
        <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">
          用户提供原文，未独立联网验证。不会请求来源 URL 或自动启用搜索。
        </p>
        <label className="block space-y-1 text-sm">
          文章正文
          <Textarea
            aria-label="粘贴文章正文"
            className="min-h-32"
            value={article}
            onChange={(e) => {
              setArticle(e.target.value)
              setError('')
            }}
            placeholder="粘贴用户有权使用的文章正文…"
          />
        </label>
        <p
          className={
            'text-xs ' +
            (article.trim().length > MAX_ARTICLE_TEXT
              ? 'text-destructive'
              : 'text-muted-foreground')
          }
        >
          {article.trim().length.toLocaleString()} / {MAX_ARTICLE_TEXT.toLocaleString()} 字符
        </p>
        <div className="grid gap-3">
          <label className="block space-y-1 text-sm">
            来源标题（可选）
            <Input
              aria-label="来源标题（可选）"
              value={sourceTitle}
              onChange={(e) => {
                setSourceTitle(e.target.value)
                setError('')
              }}
            />
          </label>
          <label className="block space-y-1 text-sm">
            来源网址（可选，只作标记）
            <Input
              aria-label="来源网址（可选，只作标记）"
              placeholder="https://example.com/article"
              value={sourceUrl}
              onChange={(e) => {
                setSourceUrl(e.target.value)
                setError('')
              }}
            />
          </label>
          <label className="block space-y-1 text-sm">
            任务要求（可选）
            <Input
              aria-label="任务要求（可选）"
              value={task}
              onChange={(e) => {
                setTask(e.target.value)
                setError('')
              }}
            />
          </label>
        </div>
      </div>
    ) : (
      <div className="space-y-3">
        <label className="block space-y-1 text-sm">
          {webpage ? '文章网址' : '任务描述'}
          <Textarea
            aria-label="工作流输入"
            className={webpage ? 'min-h-20' : 'min-h-32'}
            placeholder={
              webpage ? '粘贴一个公开文章网址，也可以补充总结要求…' : '描述希望工作流完成的任务…'
            }
            value={text}
            onChange={(event) => updateText(event.target.value)}
          />
        </label>
      </div>
    )

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) onOpenChange(value)
      }}
    >
      <DialogContent showCloseButton={false} className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <DialogTitle>运行 · {title}</DialogTitle>
        <DialogDescription>
          {manualOnly
            ? '粘贴原文创建独立运行，不修改原有记录。'
            : webpage
              ? allowManual
                ? '读取公开文章网址，或直接粘贴原文。'
                : '通过 Tavily 读取公开文章网址；手动原文请从首页网页分析模板建立新运行。'
              : '描述任务，工作流将按当前版本执行并记录结果。无需输入时可以留空。'}
        </DialogDescription>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {webpage && allowManual && !manualOnly ? (
            <Tabs
              value={mode}
              onValueChange={(value) => {
                setMode(value as typeof mode)
                setError('')
              }}
              activationMode="manual"
              className="gap-3"
            >
              <TabsList className="w-full" aria-label="输入方式">
                <TabsTrigger value="text">文章网址</TabsTrigger>
                <TabsTrigger value="manual">粘贴正文</TabsTrigger>
              </TabsList>
              <TabsContent value={mode}>{normalFields}</TabsContent>
            </Tabs>
          ) : (
            normalFields
          )}
          {error && (
            <div role="alert" className="text-sm text-destructive">
              {error}
            </div>
          )}
        </div>
        <DialogFooter className="shrink-0">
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
