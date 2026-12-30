import { Tabs, TabsList, TabsTrigger, TabsContent } from '../ui/tabs.tsx'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '../ui/collapsible.tsx'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../ui/table.tsx'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import 'highlight.js/styles/github-dark.min.css'
import { useState, type ReactNode } from 'react'
import { Button } from '../ui/button.tsx'
import { Copy, Download } from 'lucide-react'

function safeLink(url: string) {
  try {
    const parsed = new URL(url)
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : ''
  } catch {
    return ''
  }
}
/** 外部模型内容为不可信资料：禁用 HTML、远程图片和非 HTTP(S) 链接。 */
function Article({ text }: { text: string }) {
  return (
    <div className="run-markdown min-w-0 max-w-full [overflow-wrap:anywhere] text-sm leading-7">
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        skipHtml
        urlTransform={safeLink}
        components={{
          a: ({ href, children }) =>
            href ? (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          img: ({ alt }) => (
            <span className="text-muted-foreground">[图片：{alt || '已隐藏'}]</span>
          ),
          table: ({ children }) => (
            <div className="overflow-x-auto">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  )
}
function DataValue({ value }: { value: unknown }) {
  if (value === undefined || value === null)
    return <p className="text-sm text-muted-foreground">{value === null ? 'null' : '暂无数据'}</p>
  if (typeof value === 'string') return <Article text={value} />
  if (typeof value !== 'object') return <span className="text-sm">{String(value)}</span>
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-sm text-muted-foreground">空列表</span>
    const rows = value.every((item) => item && typeof item === 'object' && !Array.isArray(item))
    if (rows) {
      const records = value as Record<string, unknown>[]
      const fields = [...new Set(records.flatMap(Object.keys))]
      if (
        fields.length <= 6 &&
        records.every((row) => Object.values(row).every((v) => v === null || typeof v !== 'object'))
      )
        return (
          <div className="overflow-x-auto">
            <Table className="w-full text-left text-sm">
              <TableHeader className="bg-muted">
                <TableRow>
                  {fields.map((field) => (
                    <TableHead key={field} className="p-2 font-medium">
                      {field}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.map((row, i) => (
                  <TableRow key={i} className="border-b">
                    {fields.map((field) => (
                      <TableCell
                        key={field}
                        className="p-2 align-top whitespace-normal break-words"
                      >
                        <DataValue value={row[field]} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )
    }
    return (
      <ol className="space-y-2">
        {value.map((item, i) => (
          <li key={i} className="flex min-w-0 gap-2">
            <span className="text-xs text-muted-foreground">{i + 1}.</span>
            <div className="min-w-0 flex-1">
              <DataValue value={item} />
            </div>
          </li>
        ))}
      </ol>
    )
  }
  return (
    <dl className="space-y-3">
      {Object.entries(value).map(([key, item]) => (
        <div key={key} className="min-w-0 border-l-2 pl-3">
          <dt className="mb-1 break-words text-xs font-medium text-muted-foreground">{key}</dt>
          <dd className="min-w-0">
            <DataValue value={item} />
          </dd>
        </div>
      ))}
    </dl>
  )
}
export function RawJson({
  value,
  title = '原始 JSON（调试）',
  name = '原始数据',
}: {
  value: unknown
  title?: string
  name?: string
}) {
  const [open, setOpen] = useState(false)
  if (value === undefined) return null
  return (
    <Collapsible className="rounded-md border bg-muted/20 p-2" open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="text-xs text-muted-foreground">{title}</CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        {open && (
          <>
            <ContentActions name={name} value={value} format="json" icons />
            <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-all text-xs">
              {JSON.stringify(value, null, 2)}
            </pre>
          </>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
export function ContentView({
  title,
  value,
  raw = value,
  previewTabs = false,
  showRaw = true,
  actions,
}: {
  title: string
  value: unknown
  raw?: unknown
  previewTabs?: boolean
  showRaw?: boolean
  actions?: ReactNode | ((format: 'preview' | 'json') => ReactNode)
}) {
  const [tab, setTab] = useState<'preview' | 'json'>('preview')
  const [expanded, setExpanded] = useState(false)
  if (previewTabs)
    return (
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as 'preview' | 'json')}
        activationMode="manual"
        className="min-w-0 gap-2"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold">{title}</h3>
          {typeof actions === 'function' ? actions(tab) : actions}
        </div>
        <TabsList
          variant="line"
          className="h-auto w-full justify-start rounded-none border-b px-0 py-0"
          aria-label="输出格式"
        >
          {(['preview', 'json'] as const).map((item) => (
            <TabsTrigger
              key={item}
              value={item}
              className="h-8 flex-none rounded-none px-3 text-xs"
            >
              {item === 'preview' ? '预览 (Markdown)' : '原始输出 (JSON)'}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={tab} className="min-w-0 rounded-md border bg-background p-3">
          {tab === 'preview' ? (
            <DataValue value={value} />
          ) : (
            <pre className="max-h-[36rem] overflow-auto whitespace-pre-wrap break-all text-xs">
              {JSON.stringify(raw, null, 2) ?? '暂无数据'}
            </pre>
          )}
        </TabsContent>
      </Tabs>
    )
  const long = (JSON.stringify(value)?.length ?? 0) > 4000
  if (long && !expanded)
    return (
      <section className="min-w-0 space-y-2">
        <h3 className="text-xs font-semibold">{title}</h3>
        {typeof value === 'string' && (
          <p className="rounded-lg border bg-background p-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
            {value.slice(0, 400)}…
          </p>
        )}
        <Button variant="outline" size="sm" onClick={() => setExpanded(true)}>
          展开长内容 · {title}
        </Button>
        {showRaw && <ContentActions name={title} value={raw} format="json" icons />}
      </section>
    )
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="text-xs font-semibold">{title}</h3>
      {long && (
        <Button variant="ghost" size="sm" onClick={() => setExpanded(false)}>
          折叠长内容 · {title}
        </Button>
      )}
      <div className="min-w-0 rounded-lg border bg-background p-3">
        <DataValue value={value} />
      </div>
      {showRaw && <RawJson value={raw} name={title} />}
    </section>
  )
}
export function artifactText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'text' in value && typeof value.text === 'string')
    return value.text
  return JSON.stringify(value, null, 2) ?? ''
}
type ArtifactFormat = 'preview' | 'json'
function exportedArtifact(value: unknown, format: ArtifactFormat) {
  const isText =
    format === 'preview' &&
    (typeof value === 'string' ||
      (value !== null &&
        typeof value === 'object' &&
        'text' in value &&
        typeof value.text === 'string'))
  return {
    text: isText ? artifactText(value) : (JSON.stringify(value, null, 2) ?? ''),
    extension: isText ? '.md' : '.json',
    mime: isText ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8',
  }
}
/** 原始输出导出完整冻结 JSON；Markdown 预览导出只在明确选择预览时生效。 */
export function downloadArtifact(
  name: string,
  value: unknown,
  format: ArtifactFormat = typeof value === 'string' ? 'preview' : 'json',
) {
  const artifact = exportedArtifact(value, format)
  const url = URL.createObjectURL(new Blob([artifact.text], { type: artifact.mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = name.replace(/[^a-zA-Z0-9_\-一-龥]/g, '_') + artifact.extension
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function ContentActions({
  name,
  value,
  icons = false,
  format = 'preview',
}: {
  name: string
  value: unknown
  icons?: boolean
  format?: ArtifactFormat
}) {
  const [hint, setHint] = useState('')
  if (value === undefined) return null
  const label =
    format === 'json' ||
    !(
      typeof value === 'string' ||
      (value !== null &&
        typeof value === 'object' &&
        'text' in value &&
        typeof value.text === 'string')
    )
      ? 'JSON'
      : 'Markdown'
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="ghost"
        size={icons ? 'icon-sm' : 'sm'}
        aria-label={'复制 ' + label}
        title={'复制 ' + label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(exportedArtifact(value, format).text)
            setHint('已复制')
          } catch {
            setHint('复制失败，请手动选择内容')
          }
        }}
      >
        <Copy />
        {!icons && '复制 ' + label}
      </Button>
      <Button
        variant={icons ? 'ghost' : 'outline'}
        size={icons ? 'icon-sm' : 'sm'}
        aria-label={'导出 ' + label}
        title={'导出 ' + label}
        onClick={() => downloadArtifact(name, value, format)}
      >
        <Download />
        {!icons && '导出 ' + label}
      </Button>
      {hint && (
        <span role="status" className="text-xs text-muted-foreground">
          {hint}
        </span>
      )}
    </div>
  )
}
