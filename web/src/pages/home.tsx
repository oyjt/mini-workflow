import { studioExamples } from '../../../studio/examples.ts'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../components/ui/dialog.tsx'
import { runs } from '../api/runs.ts'
import { runLabels } from '../lib/run-view.ts'
import type { WorkflowRun } from '../../../src/types.ts'
import {
  Workflow,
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
import { GenerateDialog } from '../components/workflow/generate-dialog.tsx'
import { TaskInputDialog } from '../components/workflow/task-input-dialog.tsx'
import type { ParsedDocument } from '../../../studio/document.ts'

export function WorkflowList() {
  const [recent, setRecent] = useState<WorkflowRun[]>([])
  const [docs, setDocs] = useState<ParsedDocument[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [query, setQuery] = useState('')
  const [examplesOpen, setExamplesOpen] = useState(false)
  const [generateOpen, setGenerateOpen] = useState(false)
  const [runningDoc, setRunningDoc] = useState<ParsedDocument | null>(null)
  const [deleting, setDeleting] = useState<ParsedDocument | null>(null)
  const upload = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const refresh = async () => {
    try {
      const [docs, history] = await Promise.all([workflows.list(), runs.list()])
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
    <section className="mx-auto max-w-6xl px-7 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-widest text-primary">
            WORKSPACE / DAG
          </div>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight">工作流</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            用 AI 生成、编辑或选择工作流，执行指定任务。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setGenerateOpen(true)}>
            <Sparkles size={16} /> AI 生成
          </Button>
          <Button variant="outline" onClick={() => setExamplesOpen(true)}>
            示例模板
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
          <Button asChild>
            <Link to="/workflows/new">
              <Plus size={16} />
              创建工作流
            </Link>
          </Button>
        </div>
      </div>
      <div className="mt-7 flex items-center justify-between">
        <div className="flex w-72 items-center gap-2 rounded-lg border bg-card px-3">
          <Search size={16} className="text-muted-foreground" />
          <input
            aria-label="搜索工作流"
            placeholder="搜索工作流"
            className="w-full min-w-0 bg-transparent! py-2.5 text-sm outline-none"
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
              className="rounded-xl border bg-card p-4 shadow-sm transition hover:border-primary/50"
            >
              <Link
                to={'/workflows/' + doc.definition.id}
                className="group flex items-start justify-between gap-3"
              >
                <div className="flex items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <Workflow size={21} />
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate font-semibold">{doc.name}</h2>
                    <div className="mt-1 text-xs text-muted-foreground">
                      v{doc.version} ·{' '}
                      {recent.find((r) => r.definition.id === doc.definition.id)
                        ? runLabels[
                            recent.find((r) => r.definition.id === doc.definition.id)!.status
                          ]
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
              <div className="mt-5 flex flex-wrap items-center gap-1 border-t pt-3">
                <Button size="sm" variant="outline" onClick={() => setRunningDoc(doc)}>
                  运行
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void action(() => workflows.save(copyDocument(doc)))}
                >
                  <Copy size={14} />
                  复制
                </Button>
                <Button size="sm" variant="ghost" onClick={() => exportDocument(doc)}>
                  <Download size={14} />
                  导出
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto text-destructive"
                  onClick={() => setDeleting(doc)}
                >
                  <Trash2 size={14} />
                  删除
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}
      <GenerateDialog
        open={generateOpen}
        onOpenChange={setGenerateOpen}
        onCreated={(doc) => navigate('/workflows/' + doc.definition.id)}
      />
      {runningDoc && (
        <TaskInputDialog
          title={runningDoc.name}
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
      <Dialog open={examplesOpen} onOpenChange={setExamplesOpen}>
        <DialogContent>
          <DialogTitle>示例工作流</DialogTitle>
          <DialogDescription>
            选择模板后可编辑并运行。真实 AI 模板需要配置模型，离线演示无需 API Key。
          </DialogDescription>
          <div className="grid gap-2">
            {studioExamples.map((doc) => (
              <button
                className="flex items-center justify-between rounded-lg border bg-card p-3 text-left text-sm hover:border-primary"
                key={doc.definition.id}
                onClick={() => {
                  setExamplesOpen(false)
                  void action(async () => {
                    const saved = await workflows.save(copyDocument(doc, doc.name))
                    navigate('/workflows/' + saved.definition.id)
                  })
                }}
              >
                <span className="font-medium">{doc.name}</span>
                <span className="text-xs text-muted-foreground">
                  {doc.definition.nodes.length} 节点
                </span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogTitle>删除工作流？</DialogTitle>
          <DialogDescription>删除「{deleting?.name}」模板，已保存运行不受影响。</DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              取消
            </Button>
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
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
