import { useEffect, useState } from 'react'
import { Bot, Globe, Shield, BookOpen, RefreshCw } from 'lucide-react'
import { workflows } from '../api/client.ts'
import { Card } from '../components/ui/card.tsx'
import { Badge } from '../components/ui/badge.tsx'
import { Button } from '../components/ui/button.tsx'
type Status = Awaited<ReturnType<typeof workflows.aiStatus>>
export function Settings() {
  const [status, setStatus] = useState<Status>()
  const [error, setError] = useState('')
  const refresh = async () => {
    try {
      setStatus(await workflows.aiStatus())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败')
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  return (
    <section className="mx-auto max-w-5xl space-y-4 px-4 py-5 sm:px-7 sm:py-7">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">设置</h1>
          <p className="mt-2 text-sm text-muted-foreground">查看本地服务配置与实际可用能力。</p>
        </div>
        <Button variant="outline" onClick={() => void refresh()}>
          <RefreshCw /> 刷新
        </Button>
      </header>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {!status ? (
        <p className="text-muted-foreground">加载配置…</p>
      ) : (
        <>
          <Card className="gap-3 p-4 shadow-xs">
            <h2 className="flex items-center gap-2 font-semibold">
              <Bot size={18} />
              模型
            </h2>
            <Badge variant="secondary">
              {status.configured ? '已配置 AI 模型' : '尚未配置 AI 模型'}
            </Badge>
            <ul className="space-y-1 text-sm text-muted-foreground">
              {status.models.map((model) => {
                const budget = status.outputBudgets.find((entry) => entry.model === model)
                return (
                  <li key={model} className="flex flex-wrap items-center justify-between gap-2">
                    <span>{model}</span>
                    {budget && (
                      <span>每次输出：{budget.maxOutputTokens ?? 'SDK / 供应商默认'}</span>
                    )}
                  </li>
                )
              })}
            </ul>
            <p className="text-xs text-muted-foreground">
              在服务端 .env 配置 AI_MODEL、AI_API_KEY 和可选 AI_BASE_URL（Anthropic Messages
              端点的基础地址）；输出预算由 AI_MAX_OUTPUT_TOKENS 和 AI_MODEL_OUTPUT_TOKENS
              设置，重启后生效。节点可单独覆盖。
            </p>
          </Card>
          <Card className="gap-3 p-5 shadow-xs">
            <h2 className="flex items-center gap-2 font-semibold">
              <Globe size={18} />
              联网工具
            </h2>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt>搜索</dt>
              <dd>Tavily Search</dd>
              <dt>网页提取</dt>
              <dd>Tavily Extract</dd>
              <dt>访问方式</dt>
              <dd>
                {status.webTools?.access === 'key' ? '服务端密钥（可能计费）' : '免密（免费限流）'}
              </dd>
              <dt>本地网页读取</dt>
              <dd>本地受限 HTTP(S)</dd>
              <dt>文本附件</dt>
              <dd>仅本次运行显式授权</dd>
              <dt>确定性计算器</dt>
              <dd>确定性有限运算</dd>
            </dl>
            <p className="text-xs text-muted-foreground">
              与模型连接解耦，公开联网须明确授权。服务端 TAVILY_API_KEY 可选；
              未配置时采用免密模式。配置不代表实际联网成功。不发送附件、不自动回退。
            </p>
          </Card>
          <Card className="gap-3 p-5 shadow-xs">
            <h2 className="flex items-center gap-2 font-semibold">
              <BookOpen size={18} />
              本地 Skills
            </h2>
            {status.skills.length ? (
              <ul className="text-sm text-muted-foreground">
                {status.skills.map((skill) => (
                  <li key={skill}>{skill}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">未发现本地技能。</p>
            )}
          </Card>
          <Card className="gap-3 p-5 shadow-xs">
            <h2 className="flex items-center gap-2 font-semibold">
              <Shield size={18} />
              安全边界
            </h2>
            <p className="text-sm text-muted-foreground">
              密钥仅保存在服务端；工具权限由节点配置控制，运行历史保存在本地 SQLite 中。
            </p>
          </Card>
        </>
      )}
    </section>
  )
}
