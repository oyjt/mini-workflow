import { useEffect, useState } from 'react'
import { Bot, Globe, Shield, BookOpen, RefreshCw } from 'lucide-react'
import { workflows } from '../api/client.ts'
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
    <section className="mx-auto max-w-4xl space-y-5 px-5 py-8 sm:px-8">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-semibold">设置</h1>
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
          <section className="space-y-3 rounded-xl border bg-card p-5">
            <h2 className="flex items-center gap-2 font-semibold">
              <Bot size={18} />
              模型
            </h2>
            <p className="text-sm">{status.configured ? '已配置 AI 模型' : '尚未配置 AI 模型'}</p>
            <ul className="space-y-1 text-sm text-muted-foreground">
              {status.models.map((model) => (
                <li key={model}>{model}</li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              在服务端 .env 配置 AI_MODEL、AI_BASE_URL 与 AI_API_KEY（或
              AI_GATEWAY_API_KEY），重启后生效。
            </p>
          </section>
          <section className="space-y-3 rounded-xl border bg-card p-5">
            <h2 className="flex items-center gap-2 font-semibold">
              <Globe size={18} />
              联网工具
            </h2>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt>搜索</dt>
              <dd>{status.webTools?.search ? 'DeepSeek Search · 已配置' : '未配置'}</dd>
              <dt>网页读取</dt>
              <dd>
                {status.webTools?.fetch === 'deepseek' ? 'DeepSeek Fetch' : '本地受限 HTTP(S)'}
              </dd>
            </dl>
            <p className="text-xs text-muted-foreground">
              服务端设置 DEEPSEEK_WEB_API_KEY 启用搜索；AI_WEB_FETCH_PROVIDER=deepseek 则使用
              DeepSeek Fetch（默认 local）。服务调用可能产生费用，需明确配置并重启服务。
            </p>
          </section>
          <section className="space-y-3 rounded-xl border bg-card p-5">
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
          </section>
          <section className="space-y-3 rounded-xl border bg-card p-5">
            <h2 className="flex items-center gap-2 font-semibold">
              <Shield size={18} />
              安全边界
            </h2>
            <p className="text-sm text-muted-foreground">
              密钥仅保存在服务端；工具权限由节点配置控制，运行历史保存在本地 SQLite 中。
            </p>
          </section>
        </>
      )}
    </section>
  )
}
