import { SelectField, SelectOption } from '../components/ui/select-field.tsx'
import { Textarea } from '../components/ui/textarea.tsx'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  Search,
  Code2,
  ShieldCheck,
  Pencil,
  Globe2,
  Layers3,
  Play,
  LoaderCircle,
  FileText,
} from 'lucide-react'
import { workflows } from '../api/client.ts'
import { runs } from '../api/runs.ts'
import { Button } from '../components/ui/button.tsx'
import { GenerateDialog } from '../components/workflow/generate-dialog.tsx'
import { TemplateDialog } from '../components/workflow/template-dialog.tsx'
import { TaskInputDialog } from '../components/workflow/task-input-dialog.tsx'
import { RunStatusLabel } from '../components/workflow/run-summary.tsx'
import { RunActions } from '../components/workflow/run-actions.tsx'
import { RunDeleteDialog } from '../components/workflow/run-delete-dialog.tsx'
import { durationLabel, relativeStartLabel, startedAtLabel } from '../lib/run-present.ts'
import {
  classifyTask,
  categoryLabels,
  generationCategorySchema,
  type GenerationCategory,
} from '../../../studio/templates.ts'
import type { RunSummary } from '../../../studio/run-summary.ts'

const cards = [
  {
    id: 'research',
    icon: Search,
    color: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-300',
    description: '多源信息收集、分析与结构化总结',
  },
  {
    id: 'software',
    icon: Code2,
    color: 'bg-muted text-primary',
    description: '需求分析、方案设计与实现规划',
  },
  {
    id: 'review',
    icon: ShieldCheck,
    color: 'bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-300',
    description: '代码质量、安全性与改进建议',
  },
  {
    id: 'content',
    icon: Pencil,
    color: 'bg-orange-50 text-orange-600 dark:bg-orange-950 dark:text-orange-300',
    description: '资料整理、写作、审稿与润色',
  },
  {
    id: 'knowledge',
    icon: Globe2,
    color: 'bg-sky-50 text-sky-600 dark:bg-sky-950 dark:text-sky-300',
    description: '读取网页内容并提取关键信息',
  },
  {
    id: 'evaluation',
    icon: Layers3,
    color: 'bg-orange-50 text-orange-600 dark:bg-orange-950 dark:text-orange-300',
    description: '技术选型、方案对比与风险评估',
  },
] as const

type Template = Awaited<ReturnType<typeof workflows.templates>>[number]
export function Home() {
  const navigate = useNavigate()
  const [templates, setTemplates] = useState<Template[]>([])
  const [history, setHistory] = useState<RunSummary[]>([])
  const [deleting, setDeleting] = useState<string[]>([])
  const [prompt, setPrompt] = useState('')
  const [category, setCategory] = useState<GenerationCategory>('auto')
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [draft, setDraft] = useState<Awaited<ReturnType<typeof workflows.generate>> | null>(null)
  const [generating, setGenerating] = useState(false)
  const [copying, setCopying] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [run, setRun] = useState<Template | null>(null)
  const refreshHistory = async () => {
    try {
      setHistory((await runs.summary({ pageSize: 5 })).items)
    } catch (error) {
      setError(error instanceof Error ? error.message : '加载运行记录失败')
    }
  }
  useEffect(() => {
    void workflows
      .aiStatus()
      .then((s) => setConfigured(s.configured))
      .catch(() => setConfigured(false))
    void workflows
      .templates()
      .then(setTemplates)
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false))
    void refreshHistory()
  }, [])
  const generate = async () => {
    if (generating || configured !== true || prompt.trim().length < 5) return
    setGenerating(true)
    setError('')
    try {
      setDraft(await workflows.generate(prompt, undefined, category))
    } catch (error) {
      setError(error instanceof Error ? error.message : '生成失败')
    } finally {
      setGenerating(false)
    }
  }
  const edit = async (id: string) => {
    setCopying(id)
    setError('')
    try {
      const saved = await workflows.save(await workflows.template(id))
      navigate('/workflows/' + saved.definition.id)
    } catch (error) {
      setError(error instanceof Error ? error.message : '创建工作流副本失败')
    } finally {
      setCopying(null)
    }
  }
  return (
    <section className="mx-auto max-w-6xl px-4 py-5 sm:px-7 sm:py-7">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">开始一个任务</h1>
        <p className="text-sm text-muted-foreground">
          使用 AI 工作流高效完成调研、开发、审查和内容创作等任务
        </p>
        <form
          className="mt-5 rounded-xl border bg-card p-3 shadow-xs focus-within:border-ring"
          onSubmit={(event) => {
            event.preventDefault()
            void generate()
          }}
        >
          <Textarea
            aria-label="任务描述"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            maxLength={8000}
            disabled={generating}
            placeholder="描述你要完成的任务，例如：帮我总结这篇新闻及网址…"
            className="min-h-16 w-full resize-y border-0 bg-transparent! px-2 py-1.5 text-sm shadow-none focus-visible:ring-0 focus-visible:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              任务类别
              <SelectField
                aria-label="任务类别"
                value={category}
                disabled={generating}
                onValueChange={(selectedValue) =>
                  setCategory(generationCategorySchema.parse(selectedValue))
                }
                className="rounded-md border bg-background px-2 py-1 text-foreground"
              >
                <SelectOption value="auto">
                  自动识别{prompt.trim() ? ' · ' + categoryLabels[classifyTask(prompt)] : ''}
                </SelectOption>
                {Object.entries(categoryLabels).map(([key, label]) => (
                  <SelectOption value={key} key={key}>
                    {label}
                  </SelectOption>
                ))}
              </SelectField>
            </label>
            <Button
              type="submit"
              disabled={generating || configured !== true || prompt.trim().length < 5}
            >
              {generating ? <LoaderCircle className="animate-spin" /> : <Play />}
              {generating ? '生成中…' : '生成工作流并运行'}
            </Button>
          </div>
          {configured === false && (
            <p className="mt-2 text-xs text-muted-foreground">
              未配置 AI 模型，请在服务端 .env 配置后重启；仍可编辑模板。
            </p>
          )}
        </form>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="mt-6 flex items-center gap-4">
        <h2 className="shrink-0 text-sm font-medium">或从内置工作流开始</h2>
        <span className="h-px flex-1 bg-border" />
      </div>
      {loading ? (
        <p className="py-8 text-center text-sm text-muted-foreground">加载模板…</p>
      ) : (
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map(({ id, icon: Icon, color, description }) => {
            const template = templates.find((item) => item.id === id)
            if (!template) return null
            return (
              <article
                key={id}
                className="flex flex-col justify-between gap-3 rounded-xl border bg-card p-3 shadow-xs"
              >
                <button
                  type="button"
                  aria-label={'预览 ' + template.title}
                  className="flex items-start gap-3 text-left"
                  onClick={() => setPreview(id)}
                >
                  <span className={'grid size-10 shrink-0 place-items-center rounded-lg ' + color}>
                    <Icon size={22} />
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-semibold">{template.title}</h3>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {description}
                    </p>
                  </div>
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-transparent bg-primary/10 text-primary hover:bg-primary/20 hover:text-primary"
                    onClick={() => setRun(template)}
                  >
                    <Play /> 运行
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={copying !== null}
                    onClick={() => void edit(id)}
                  >
                    {copying === id ? <LoaderCircle className="animate-spin" /> : <Pencil />} 编辑
                  </Button>
                </div>
              </article>
            )
          })}
        </div>
      )}
      <section className="mt-6">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">最近运行</h2>
          <Link
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            to="/runs"
          >
            查看全部 <ArrowRight size={14} />
          </Link>
        </div>
        {history.length ? (
          <div className="mt-2 overflow-hidden rounded-lg border bg-card">
            {history.map((item) => (
              <div
                key={item.id}
                className="flex min-w-0 items-center gap-1.5 border-b px-2 py-2 last:border-b-0 hover:bg-muted/40 sm:gap-3 sm:px-3"
              >
                <FileText size={16} className="shrink-0 text-muted-foreground" />
                <Link
                  to={'/runs/' + item.id}
                  className="min-w-0 flex-1 truncate text-sm font-medium hover:underline"
                >
                  {item.title}
                </Link>
                <span className="hidden max-w-32 truncate rounded bg-muted px-2 py-1 text-xs md:inline">
                  {item.workflowName}
                </span>
                <RunStatusLabel status={item.status} />
                <span
                  title={startedAtLabel(item.createdAt)}
                  className="hidden text-xs text-muted-foreground sm:inline"
                >
                  {relativeStartLabel(item.createdAt)}
                </span>
                <span className="hidden text-xs tabular-nums text-muted-foreground lg:inline">
                  {durationLabel(item)}
                </span>
                <RunActions run={item} onDelete={() => setDeleting([item.id])} onError={setError} />
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-2 rounded-lg border bg-card p-5 text-center text-sm text-muted-foreground">
            暂无运行记录
          </p>
        )}
      </section>
      {deleting.length > 0 && (
        <RunDeleteDialog
          ids={deleting}
          onClose={() => setDeleting([])}
          onError={setError}
          onDeleted={async (ids) => {
            setHistory((old) => old.filter((item) => !ids.includes(item.id)))
            setError('')
            await refreshHistory()
            setDeleting([])
          }}
        />
      )}
      {draft && (
        <GenerateDialog
          open
          onOpenChange={(open) => {
            if (!open) setDraft(null)
          }}
          initialPrompt={prompt}
          initialCategory={category}
          initialDraft={draft.document}
          initialGeneration={draft.source}
          onCreated={(doc) => navigate('/workflows/' + doc.definition.id)}
        />
      )}
      {preview && (
        <TemplateDialog
          open
          initialTemplate={preview}
          onOpenChange={(open) => {
            if (!open) setPreview(null)
          }}
          onCreated={(doc) => navigate('/workflows/' + doc.definition.id)}
        />
      )}
      {run && (
        <TaskInputDialog
          open
          title={run.title}
          webpage={run.id === 'knowledge'}
          // 内置非网页模板已按显式附件输入动态授予 readFile；不改变服务端工具规则。
          allowAttachments={run.id !== 'knowledge'}
          onOpenChange={(open) => {
            if (!open) setRun(null)
          }}
          onRun={async (input) => navigate('/runs/' + (await runs.startTemplate(run.id, input)).id)}
        />
      )}
    </section>
  )
}
