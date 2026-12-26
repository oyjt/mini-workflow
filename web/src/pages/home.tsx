import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowUpRight,
  BookOpen,
  Braces,
  FileCheck2,
  FilePenLine,
  FlaskConical,
  Globe2,
  Play,
  Sparkles,
} from 'lucide-react'
import { workflows } from '../api/client.ts'
import { runs } from '../api/runs.ts'
import { Button } from '../components/ui/button.tsx'
import { GenerateDialog } from '../components/workflow/generate-dialog.tsx'
import { TemplateDialog } from '../components/workflow/template-dialog.tsx'
import { TaskInputDialog } from '../components/workflow/task-input-dialog.tsx'
import { classifyTask, categoryLabels } from '../../../studio/templates.ts'

const icons = {
  research: BookOpen,
  evaluation: FlaskConical,
  software: Braces,
  knowledge: Globe2,
  review: FileCheck2,
  content: FilePenLine,
}
type Template = Awaited<ReturnType<typeof workflows.templates>>[number]
export function Home() {
  const navigate = useNavigate()
  const [templates, setTemplates] = useState<Template[]>([])
  const [prompt, setPrompt] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [generate, setGenerate] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const [run, setRun] = useState<Template | null>(null)
  useEffect(() => {
    void workflows
      .templates()
      .then(setTemplates)
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false))
  }, [])
  return (
    <section className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-8">
      <div className="mx-auto max-w-3xl space-y-3 text-center">
        <div className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground">
          <Sparkles size={14} /> Workflow Studio
        </div>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">今天想完成什么任务？</h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          描述目标，AI 帮你匹配并编排工作流；也可以直接使用下方的内置模板。
        </p>
        <div className="rounded-2xl border bg-card p-3 text-left shadow-sm focus-within:border-ring">
          <textarea
            aria-label="任务描述"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            maxLength={8000}
            placeholder="例如：帮我分析一篇网页，或者制定完整的软件研发方案…"
            className="min-h-20 w-full resize-y border-0 bg-transparent! p-3 text-sm outline-none focus-visible:outline-none sm:text-base"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-1">
            <span className="text-xs text-muted-foreground">
              {prompt.trim()
                ? '任务类别：' + categoryLabels[classifyTask(prompt)]
                : '执行前预览并确认工作流'}
            </span>
            <Button disabled={prompt.trim().length < 5} onClick={() => setGenerate(true)}>
              <Sparkles /> AI 生成
            </Button>
          </div>
        </div>
      </div>
      <div className="mt-8 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">内置工作流</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            按任务选择真实可执行的模板。直接运行不创建工作流副本。
          </p>
        </div>
        <Button asChild variant="outline">
          <Link to="/workflows">
            我的工作流 <ArrowUpRight />
          </Link>
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      )}
      {loading ? (
        <p className="py-10 text-center text-sm text-muted-foreground">加载模板…</p>
      ) : (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((template) => {
            const Icon = icons[template.id as keyof typeof icons] ?? Sparkles
            return (
              <article
                key={template.id}
                className="flex flex-col gap-3 rounded-xl border bg-card p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="grid size-10 place-items-center rounded-lg bg-muted text-primary">
                    <Icon size={20} />
                  </span>
                  <span className="text-xs text-muted-foreground">{template.nodeCount} 个节点</span>
                </div>
                <h3 className="font-semibold">{template.title}</h3>
                <p className="flex-1 text-sm leading-relaxed text-muted-foreground">
                  {template.description}
                </p>
                <div className="flex flex-wrap gap-2 border-t pt-3">
                  <Button size="sm" onClick={() => setRun(template)}>
                    <Play /> 运行
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setPreview(template.id)}>
                    预览
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      try {
                        const saved = await workflows.save(await workflows.template(template.id))
                        navigate('/workflows/' + saved.definition.id)
                      } catch (e) {
                        setError(String(e))
                      }
                    }}
                  >
                    编辑副本
                  </Button>
                </div>
              </article>
            )
          })}
        </div>
      )}
      {generate && (
        <GenerateDialog
          open
          onOpenChange={setGenerate}
          initialPrompt={prompt}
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
          onOpenChange={(open) => {
            if (!open) setRun(null)
          }}
          onRun={async (input) => navigate('/runs/' + (await runs.startTemplate(run.id, input)).id)}
        />
      )}
    </section>
  )
}
