import { SelectField, SelectOption } from '../ui/select-field.tsx'
import { Textarea } from '../ui/textarea.tsx'
import { useState, useEffect, lazy, Suspense } from 'react'
import { Sparkles, LoaderCircle } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog.tsx'
import { Button } from '../ui/button.tsx'
import { useNavigate } from 'react-router-dom'
import { runs } from '../../api/runs.ts'
import { workflows } from '../../api/client.ts'
import { requiresArticleInput } from '../../../../studio/agent.ts'
import { hasArticleInput } from '../../../../studio/web-input.ts'
import type { ParsedDocument } from '../../../../studio/document.ts'

import {
  categoryLabels,
  categoryExamples,
  generationCategorySchema,
  classifyTask,
  type GenerationCategory,
} from '../../../../studio/templates.ts'

const DraftPreview = lazy(() => import('./draft-preview.tsx'))
export function GenerateDialog({
  open,
  onOpenChange,
  onCreated,
  initialPrompt = '',
  initialDraft,
  initialGeneration = 'model',
  initialCategory = 'auto',
}: {
  initialPrompt?: string
  initialDraft?: ParsedDocument
  initialGeneration?: 'model' | 'template'
  initialCategory?: GenerationCategory
  open: boolean
  onOpenChange: (value: boolean) => void
  onCreated: (document: ParsedDocument) => void
}) {
  const [prompt, setPrompt] = useState(initialPrompt)
  const navigate = useNavigate()
  const [category, setCategory] = useState<GenerationCategory>(initialCategory)
  const [draft, setDraft] = useState<ParsedDocument | null>(initialDraft ?? null)
  const [generation, setGeneration] = useState(initialGeneration)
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
  const requiresArticle = Boolean(
    draft &&
    (classifyTask(prompt, category) === 'knowledge' ||
      draft.definition.nodes.some(requiresArticleInput)),
  )
  const invalidArticle = requiresArticle && !hasArticleInput(prompt)
  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await workflows.generate(prompt, undefined, category)
      setDraft(result.document)
      setGeneration(result.source)
    } catch (e) {
      setError(e instanceof Error ? e.message : '生成失败')
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    if (!draft) return
    setBusy(true)
    setError('')
    try {
      const doc = await workflows.save(draft)
      onOpenChange(false)
      onCreated(doc)
      setDraft(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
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
      <DialogContent showCloseButton={false} className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogTitle className="flex items-center gap-2">
          <Sparkles size={20} className="text-primary" /> AI 生成工作流
        </DialogTitle>
        <DialogDescription>
          描述想要的流程，生成合法 DAG 后先预览，确认运行或保存编辑；生成预览不执行节点。
        </DialogDescription>
        <label className="block text-sm">
          任务类别
          <SelectField
            containerClassName="w-full"
            aria-label="任务类别"
            value={category}
            onValueChange={(selectedValue) => {
              setCategory(generationCategorySchema.parse(selectedValue))
              setDraft(null)
            }}
            disabled={busy}
            className="mt-1 w-full rounded-md border bg-background p-2.5 text-sm"
          >
            <SelectOption value="auto">
              自动识别{prompt.trim() ? ' · ' + categoryLabels[classifyTask(prompt)] : ''}
            </SelectOption>
            {Object.entries(categoryLabels).map(([key, label]) => (
              <SelectOption key={key} value={key}>
                {label}
              </SelectOption>
            ))}
          </SelectField>
        </label>
        {!draft && (
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(categoryExamples).map(([key, suggestion]) => (
              <button
                type="button"
                key={key}
                disabled={busy}
                onClick={() => {
                  setDraft(null)
                  setPrompt(suggestion)
                  setCategory(generationCategorySchema.parse(key))
                }}
                className="rounded-lg border p-2.5 text-left text-xs hover:border-primary"
              >
                <span className="font-semibold">
                  {
                    categoryLabels[
                      generationCategorySchema.parse(key) as Exclude<GenerationCategory, 'auto'>
                    ]
                  }
                </span>
                <span className="mt-1 block text-muted-foreground">{suggestion}</span>
              </button>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          已知类别由固定 DAG 模板约束验收和审批，AI 仅细化节点职责；自由编排仍需合法性校验。
        </p>
        <Textarea
          aria-label="工作流描述"
          value={prompt}
          onChange={(e) => {
            setDraft(null)
            setPrompt(e.target.value)
          }}
          disabled={busy}
          className={
            (draft ? 'min-h-16' : 'min-h-32') +
            ' w-full rounded-lg border bg-background p-3 text-sm'
          }
          placeholder="描述步骤、并行关系、人工审批或预期产物…"
          maxLength={8000}
        />
        {configured === false && (
          <p className="rounded-md bg-muted p-3 text-xs text-muted-foreground">
            未配置模型。请在项目 .env 设置 AI_MODEL、AI_API_KEY 及可选
            AI_BASE_URL，然后重新启动服务。
          </p>
        )}
        {error && (
          <div role="alert" className="text-sm text-destructive">
            {error}
          </div>
        )}
        {draft && generation === 'template' && (
          <p
            role="status"
            className="rounded-md border bg-muted px-3 py-2 text-xs text-muted-foreground"
          >
            模型正常结束，但未返回合法的节点细化。已使用原任务创建内置模板草稿，未采用模型补充指令、未保存或执行。请确认后继续。
          </p>
        )}
        {draft && (
          <div className="h-[min(40vh,400px)] min-h-56 rounded border" aria-label="生成工作流预览">
            <Suspense fallback={<p className="p-3 text-xs">正在加载预览…</p>}>
              <DraftPreview document={draft} />
            </Suspense>
          </div>
        )}
        {invalidArticle && initialPrompt && (
          <p role="status" className="text-xs text-muted-foreground">
            网页分析需提供一个公开 HTTP(S) 文章网址；可先保存编辑，或修改描述重新生成后执行。
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setDraft(null)
              onOpenChange(false)
            }}
          >
            取消
          </Button>
          <Button
            variant={draft ? 'outline' : 'default'}
            disabled={busy || configured !== true || prompt.trim().length < 5 || Boolean(draft)}
            onClick={() => void submit()}
          >
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />}
            {busy ? '处理中…' : '生成预览'}
          </Button>
          {draft && (
            <>
              <Button
                disabled={busy}
                variant={
                  initialPrompt && !invalidArticle && configured === true ? 'outline' : 'default'
                }
                onClick={() => void save()}
              >
                保存并编辑
              </Button>
              {initialPrompt && (
                <Button
                  disabled={busy || invalidArticle || configured !== true}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      const run = await runs.startDraft(draft, prompt)
                      onOpenChange(false)
                      navigate('/runs/' + run.id)
                    } catch (e) {
                      setError(e instanceof Error ? e.message : '启动失败')
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  确认并执行
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
