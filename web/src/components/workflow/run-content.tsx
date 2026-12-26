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
    <div className="run-markdown min-w-0 break-words text-sm leading-7">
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
            <table className="w-full text-left text-sm">
              <thead className="bg-muted">
                <tr>
                  {fields.map((field) => (
                    <th key={field} className="p-2 font-medium">
                      {field}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {records.map((row, i) => (
                  <tr key={i} className="border-b">
                    {fields.map((field) => (
                      <td key={field} className="p-2 align-top">
                        <DataValue value={row[field]} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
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
export function RawJson({ value }: { value: unknown }) {
  if (value === undefined) return null
  return (
    <details className="rounded-md border bg-muted/20 p-2">
      <summary className="cursor-pointer text-xs text-muted-foreground">原始 JSON（调试）</summary>
      <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-all text-xs">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  )
}
export function ContentView({
  title,
  value,
  raw = value,
  previewTabs = false,
  actions,
}: {
  title: string
  value: unknown
  raw?: unknown
  previewTabs?: boolean
  actions?: ReactNode
}) {
  const [tab, setTab] = useState<'preview' | 'json'>('preview')
  if (previewTabs)
    return (
      <section className="min-w-0 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold">{title}</h3>
          {actions}
        </div>
        <div className="flex border-b text-xs" aria-label="输出格式">
          {(['preview', 'json'] as const).map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={tab === item}
              className={
                'border-b-2 px-3 py-2 font-medium ' +
                (tab === item
                  ? 'border-foreground bg-muted'
                  : 'border-transparent text-muted-foreground')
              }
              onClick={() => setTab(item)}
            >
              {item === 'preview' ? '预览 (Markdown)' : '原始输出 (JSON)'}
            </button>
          ))}
        </div>
        <div className="min-w-0 rounded-md border bg-background p-3">
          {tab === 'preview' ? (
            <DataValue value={value} />
          ) : (
            <pre className="max-h-[36rem] overflow-auto whitespace-pre-wrap break-all text-xs">
              {JSON.stringify(raw, null, 2) ?? '暂无数据'}
            </pre>
          )}
        </div>
      </section>
    )
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="text-xs font-semibold">{title}</h3>
      <div className="min-w-0 rounded-lg border bg-background p-3">
        <DataValue value={value} />
      </div>
      <RawJson value={raw} />
    </section>
  )
}
export function artifactText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'text' in value && typeof value.text === 'string')
    return value.text
  return JSON.stringify(value, null, 2) ?? ''
}
export function downloadArtifact(name: string, value: unknown) {
  const isText =
    typeof value === 'string' ||
    (value && typeof value === 'object' && 'text' in value && typeof value.text === 'string')
  const url = URL.createObjectURL(
    new Blob([artifactText(value)], {
      type: isText ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8',
    }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = name.replace(/[^a-zA-Z0-9_\-一-龥]/g, '_') + (isText ? '.md' : '.json')
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function ContentActions({
  name,
  value,
  icons = false,
}: {
  name: string
  value: unknown
  icons?: boolean
}) {
  const [hint, setHint] = useState('')
  if (value === undefined) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="ghost"
        size={icons ? 'icon-sm' : 'sm'}
        aria-label="复制"
        title="复制"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(artifactText(value))
            setHint('已复制')
          } catch {
            setHint('复制失败，请手动选择内容')
          }
        }}
      >
        <Copy />
        {!icons && '复制'}
      </Button>
      <Button
        variant="outline"
        size={icons ? 'icon-sm' : 'sm'}
        aria-label="导出"
        title="导出"
        onClick={() => downloadArtifact(name, value)}
      >
        <Download />
        {!icons && '导出'}
      </Button>
      {hint && (
        <span role="status" className="text-xs text-muted-foreground">
          {hint}
        </span>
      )}
    </div>
  )
}
