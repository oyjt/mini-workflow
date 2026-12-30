import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '../components/ui/dropdown-menu.tsx'
import { Input } from '../components/ui/input.tsx'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
} from '../components/ui/alert-dialog.tsx'
import { runs } from '../api/runs.ts'
import { runLabels } from '../lib/run-view.ts'
import type { RunSummary } from '../../../studio/run-summary.ts'
import {
  Workflow,
  ShieldCheck,
  Code2,
  Pencil,
  Globe2,
  Layers3,
  MoreHorizontal,
  Play,
  Search,
  Plus,
  Upload,
  Download,
  Copy,
  Trash2,
  ArrowUpRight,
  Sparkles,
} from 'lucide-react'
import { useEffect, useState, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button } from '../components/ui/button.tsx'
import { workflows } from '../api/client.ts'
import { copyDocument, importDocument, exportDocument } from '../lib/import-export.ts'
import { TemplateDialog } from '../components/workflow/template-dialog.tsx'
import { GenerateDialog } from '../components/workflow/generate-dialog.tsx'
import { TaskInputDialog } from '../components/workflow/task-input-dialog.tsx'
import { requiresArticleInput } from '../../../studio/agent.ts'
import type { ParsedDocument } from '../../../studio/document.ts'

// 仅用于展示分类图标；未知名称保留通用工作流图标，不改变定义或执行语义。
const categoryIcons = [
  {
    match: /研究/,
    Icon: Search,
    color: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-300',
  },
  { match: /研发|开发/, Icon: Code2, color: 'bg-muted text-primary' },
  {
    match: /代码|审查/,
    Icon: ShieldCheck,
    color: 'bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-300',
  },
  {
    match: /内容|公众号/,
    Icon: Pencil,
    color: 'bg-orange-50 text-orange-600 dark:bg-orange-950 dark:text-orange-300',
  },
  {
    match: /网页|知识/,
    Icon: Globe2,
    color: 'bg-sky-50 text-sky-600 dark:bg-sky-950 dark:text-sky-300',
  },
  {
    match: /评估|方案/,
    Icon: Layers3,
    color: 'bg-amber-50 text-amber-600 dark:bg-amber-950 dark:text-amber-300',
  },
]
function categoryIcon(name: string) {
  return (
    categoryIcons.find((i) => i.match.test(name)) ?? {
      Icon: Workflow,
      color: 'bg-muted text-primary',
    }
  )
}
export function WorkflowList() {
  const [recent, setRecent] = useState<RunSummary[]>([])
  const [docs, setDocs] = useState<ParsedDocument[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [query, setQuery] = useState('')
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [generateOpen, setGenerateOpen] = useState(false)
  const [runningDoc, setRunningDoc] = useState<ParsedDocument | null>(null)
  const [deleting, setDeleting] = useState<ParsedDocument | null>(null)
  const upload = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const refresh = async () => {
    try {
      const [docs, history] = await Promise.all([workflows.list(), runs.latest()])
      setDocs(docs)
      setRecent(history)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  const action = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    }
  }
  const filtered = docs.filter((d) =>
    (d.name + ' ' + d.definition.id).toLowerCase().includes(query.toLowerCase()),
  )
  return (
    <section className="mx-auto max-w-6xl px-4 py-5 sm:px-7 sm:py-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">我的工作流</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            管理已保存的工作流，创建、编辑、复制或执行任务。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setGenerateOpen(true)}>
            <Sparkles size={16} /> AI 生成
          </Button>
          <Button variant="outline" onClick={() => setTemplatesOpen(true)}>
            内置模板
          </Button>
          <input
            ref={upload}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file)
                void action(async () => {
                  const saved = await workflows.save(await importDocument(file))
                  navigate('/workflows/' + saved.definition.id)
                })
              e.target.value = ''
            }}
          />
          <Button variant="outline" onClick={() => upload.current?.click()}>
            <Upload size={16} />
            导入 JSON
          </Button>
          <Button asChild variant="outline">
            <Link to="/workflows/new">
              <Plus size={16} />
              创建工作流
            </Link>
          </Button>
        </div>
      </div>
      <div className="mt-5 flex items-center justify-between">
        <div className="flex w-72 max-w-[70%] items-center gap-2 rounded-md border bg-card px-3 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30">
          <Search size={16} className="text-muted-foreground" />
          <Input
            aria-label="搜索工作流"
            placeholder="搜索工作流"
            className="w-full min-w-0 border-0 bg-transparent! px-0 shadow-none focus-visible:ring-0 focus-visible:outline-none text-sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <span className="text-xs text-muted-foreground">{filtered.length} 个工作流</span>
      </div>
      {error && (
        <div
          role="alert"
          className="mt-4 rounded-md border border-destructive/40 p-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {loading ? (
        <div className="py-12 text-center text-sm text-muted-foreground">加载中…</div>
      ) : filtered.length === 0 ? (
        <div className="mt-6 grid min-h-65 place-items-center rounded-xl border border-dashed bg-card text-center">
          <div>
            <Workflow className="mx-auto mb-3 text-muted-foreground" size={32} />
            <h2 className="font-medium">{query ? '没有匹配结果' : '还没有工作流'}</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              创建或导入一个工作流，开始构建 DAG。
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((doc) => (
            <article
              key={doc.definition.id}
              className="rounded-xl border bg-card p-3 shadow-xs transition hover:border-ring"
            >
              <Link
                to={'/workflows/' + doc.definition.id}
                className="group flex items-start justify-between gap-3"
              >
                <div className="flex items-center gap-3">
                  <span
                    className={
                      'grid size-10 shrink-0 place-items-center rounded-lg ' +
                      categoryIcon(doc.name).color
                    }
                  >
                    {(() => {
                      const Icon = categoryIcon(doc.name).Icon
                      return <Icon size={21} />
                    })()}
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate font-semibold">{doc.name}</h2>
                    <div className="mt-1 text-xs text-muted-foreground">
                      v{doc.version} ·{' '}
                      {recent.find((r) => r.workflowId === doc.definition.id)
                        ? runLabels[recent.find((r) => r.workflowId === doc.definition.id)!.status]
                        : '未运行'}{' '}
                      · {doc.definition.nodes.length} 节点 · {doc.definition.edges.length} 连线
                    </div>
                  </div>
                </div>
                <ArrowUpRight
                  size={15}
                  className="text-muted-foreground group-hover:text-primary"
                />
              </Link>
              <div className="mt-4 flex items-center gap-2 border-t pt-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="border-transparent bg-primary/10 text-primary hover:bg-primary/20 hover:text-primary"
                  onClick={() => setRunningDoc(doc)}
                >
                  <Play size={14} /> 运行
                </Button>
                <Button size="sm" variant="outline" asChild>
                  <Link to={'/workflows/' + doc.definition.id}>
                    <Pencil size={14} /> 编辑
                  </Link>
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="ml-auto"
                      aria-label={'工作流操作 ' + doc.name}
                    >
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => void action(() => workflows.save(copyDocument(doc)))}
                    >
                      <Copy /> 复制
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => exportDocument(doc)}>
                      <Download /> 导出
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(doc)}>
                      <Trash2 /> 删除
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </article>
          ))}
        </div>
      )}
      <TemplateDialog
        open={templatesOpen}
        onOpenChange={setTemplatesOpen}
        onCreated={(doc) => navigate('/workflows/' + doc.definition.id)}
      />
      <GenerateDialog
        open={generateOpen}
        onOpenChange={setGenerateOpen}
        onCreated={(doc) => navigate('/workflows/' + doc.definition.id)}
      />
      {runningDoc && (
        <TaskInputDialog
          title={runningDoc.name}
          webpage={runningDoc.definition.nodes.some(requiresArticleInput)}
          allowManual={runningDoc.definition.nodes.some((n) => n.executor === 'read-webpage')}
          open={true}
          onOpenChange={(open) => {
            if (!open) setRunningDoc(null)
          }}
          onRun={async (input) => {
            const run = await runs.start(runningDoc.definition.id, runningDoc.version, input)
            navigate('/runs/' + run.id)
          }}
        />
      )}
      <AlertDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>删除工作流？</AlertDialogTitle>
          <AlertDialogDescription>
            删除「{deleting?.name}」模板，已保存运行不受影响。
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                const doc = deleting
                setDeleting(null)
                if (doc) void action(() => workflows.remove(doc))
              }}
            >
              确认删除
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
