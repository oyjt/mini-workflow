import { Link } from 'react-router-dom'
import { Button } from '../components/ui/button.tsx'
import { Workflow, History } from 'lucide-react'
import { useEffect, useState } from 'react'

export function WorkflowList() {
  const [status, setStatus] = useState('正在连接本地服务')
  useEffect(() => {
    const abort = new AbortController()
    fetch('/api/health', { signal: abort.signal })
      .then((response) => {
        if (!response.ok) throw new Error('连接失败')
        setStatus('本地服务已连接')
      })
      .catch(() => {
        if (!abort.signal.aborted) setStatus('本地服务不可用')
      })
    return () => abort.abort()
  }, [])
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <div className="text-xs font-semibold uppercase tracking-widest text-primary">
        WORKSPACE / DAG
      </div>
      <Button asChild className="float-right">
        <Link to="/workflows/new">创建工作流</Link>
      </Button>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">工作流</h1>
      <p className="mt-2 text-sm text-muted-foreground">设计、执行和追踪可恢复的 DAG 工作流。</p>
      <div className="mt-8 grid min-h-60 place-items-center rounded-xl border border-dashed bg-card text-center">
        <div>
          <Workflow className="mx-auto mb-3 text-muted-foreground" size={32} />
          <h2 className="font-medium">工作区已就绪</h2>
          <p className="mt-2 text-sm text-muted-foreground">{status}</p>
        </div>
      </div>
    </section>
  )
}
export function RunList() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">执行记录</h1>
      <div className="mt-6 rounded-xl border bg-card p-12 text-center text-muted-foreground">
        <History className="mx-auto mb-3" size={28} />
        暂无运行记录
      </div>
    </section>
  )
}
