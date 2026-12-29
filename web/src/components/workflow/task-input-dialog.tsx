import { Tabs, TabsList, TabsTrigger, TabsContent } from '../ui/tabs.tsx'
import { Textarea } from '../ui/textarea.tsx'
import { Input } from '../ui/input.tsx'
import { useState } from 'react'
import { z } from 'zod'
import { attachmentInputSchema, hasAttachments } from '../../../../studio/tool-input.ts'
import {
  manualArticleSchema,
  MAX_ARTICLE_TEXT,
  hasArticleInput,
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

/** 自然语言、网页地址与 JSON 共用同一个运行入口。 */
export function TaskInputDialog({
  title,
  open,
  onOpenChange,
  onRun,
  initialJson = false,
  webpage = false,
  manualFirst = false,
  allowManual = true,
  initialUrl = '',
  initialTask = '',
}: {
  title: string
  open: boolean
  onOpenChange: (value: boolean) => void
  onRun: (input: JsonValue) => Promise<void>
  initialJson?: boolean
  webpage?: boolean
  manualFirst?: boolean
  allowManual?: boolean
  initialUrl?: string
  initialTask?: string
}) {
  const [mode, setMode] = useState<'text' | 'json' | 'manual'>(
    manualFirst ? 'manual' : initialJson ? 'json' : 'text',
  )
  const [text, setText] = useState(initialJson ? 'null' : '')
  const [article, setArticle] = useState('')
  const [sourceUrl, setSourceUrl] = useState(initialUrl)
  const [sourceTitle, setSourceTitle] = useState('')
  const [task, setTask] = useState(initialTask)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setError('')
    setBusy(true)
    try {
      let input: JsonValue
      if (mode === 'manual') {
        const parsed = manualArticleSchema.safeParse({
          source: 'manual',
          text: article,
          ...(sourceUrl.trim() ? { url: sourceUrl.trim() } : {}),
          ...(sourceTitle.trim() ? { title: sourceTitle.trim() } : {}),
          ...(task.trim() ? { task: task.trim() } : {}),
        })
        if (!parsed.success) throw Error('粘贴正文不能为空或超过 32,000 字符，请检查来源和任务信息')
        input = z.json().parse(parsed.data)
      } else input = mode === 'json' ? z.json().parse(JSON.parse(text)) : text.trim() || null
      if (hasAttachments(input) && !attachmentInputSchema.safeParse(input).success)
        throw Error('附件仅支持当前运行的文本、名称唯一且总字符数不超过 64,000')
      if (!allowManual && manualArticleSchema.safeParse(input).success)
        throw Error('此工作流需要 Tavily 公开来源；手动原文请使用首页网页分析模板。')
      if (webpage && !hasArticleInput(input))
        throw Error('请输入一个公开 HTTP(S) 文章网址，或使用粘贴正文模式')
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
          {webpage
            ? allowManual
              ? '读取公开文章网址，或直接粘贴原文。'
              : '通过 Tavily 读取公开文章网址；手动原文请从首页网页分析模板建立新运行。'
            : '输入任务描述、文章链接或 JSON，工作流将按保存版本执行并记录结果。'}
        </DialogDescription>
        <Tabs
          value={mode}
          onValueChange={(value) => {
            const next = value as typeof mode
            setMode(next)
            setText(next === 'json' ? 'null' : '')
            setError('')
          }}
          activationMode="manual"
          className="gap-3"
        >
          <TabsList className="w-full" aria-label="输入方式">
            {(webpage && allowManual
              ? (['text', 'manual', 'json'] as const)
              : (['text', 'json'] as const)
            ).map((item) => (
              <TabsTrigger key={item} value={item}>
                {item === 'text'
                  ? webpage
                    ? '文章网址'
                    : '任务 / 链接'
                  : item === 'manual'
                    ? '粘贴正文'
                    : 'JSON 输入'}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={mode} className="space-y-2">
            {mode === 'manual' ? (
              <div className="space-y-3">
                <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">
                  用户提供原文，未独立联网验证。不会请求来源 URL 或自动启用搜索。
                </p>
                <label className="block text-sm">
                  文章正文
                  <Textarea
                    aria-label="粘贴文章正文"
                    className="mt-1 h-36 w-full rounded-md border p-3 text-sm"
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
                  {article.trim().length.toLocaleString()} / {MAX_ARTICLE_TEXT.toLocaleString()}{' '}
                  字符
                </p>
                <div className="grid gap-2">
                  <label className="block text-xs text-muted-foreground">
                    来源标题（可选）
                    <Input
                      aria-label="来源标题（可选）"
                      placeholder="来源标题（可选）"
                      className="mt-1 w-full rounded border p-2 text-sm text-foreground"
                      value={sourceTitle}
                      onChange={(e) => {
                        setSourceTitle(e.target.value)
                        setError('')
                      }}
                    />
                  </label>
                  <label className="block text-xs text-muted-foreground">
                    来源网址（可选，只作标记）
                    <Input
                      aria-label="来源网址（可选，只作标记）"
                      placeholder="来源网址（可选，只作标记）"
                      className="mt-1 w-full rounded border p-2 text-sm text-foreground"
                      value={sourceUrl}
                      onChange={(e) => {
                        setSourceUrl(e.target.value)
                        setError('')
                      }}
                    />
                  </label>
                  <label className="block text-xs text-muted-foreground">
                    任务要求（可选）
                    <Input
                      aria-label="任务要求（可选）"
                      placeholder="任务要求（可选）"
                      className="mt-1 w-full rounded border p-2 text-sm text-foreground"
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
              <Textarea
                className={
                  'h-36 w-full rounded-md border bg-background p-3 text-sm ' +
                  (mode === 'json' ? 'font-mono' : '')
                }
                aria-label="工作流输入"
                placeholder="例如：总结 https://example.com/article 或设计一个网站"
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  setError('')
                }}
              />
            )}
            {mode === 'json' && !webpage && (
              <div className="space-y-1 text-xs text-muted-foreground">
                <p>
                  文本附件通过 JSON 粘贴授权；只对配置了读取附件工具的 Agent
                  开放，不读取本地文件路径。
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setText(
                      JSON.stringify(
                        {
                          task: '分析下面的资料',
                          attachments: [{ name: 'notes.md', text: '在此粘贴正文' }],
                        },
                        null,
                        2,
                      ),
                    )
                  }
                >
                  插入文本附件输入示例
                </Button>
              </div>
            )}
          </TabsContent>
        </Tabs>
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
