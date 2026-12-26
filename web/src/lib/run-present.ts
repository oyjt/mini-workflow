import type { WorkflowRun } from '../../../src/types.ts'
import { runDocument, elapsed } from './run-view.ts'

/** 任务标题只提取真实输入中的简短文本，结构化输入回退到冻结工作流名。 */
export function taskTitle(run: WorkflowRun) {
  const raw = run.input
  let title = typeof raw === 'string' ? raw : ''
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const key of ['task', 'title', 'prompt', 'input', 'url', 'requirement']) {
      const value = raw[key]
      if (typeof value === 'string' && value.trim()) {
        title = value
        break
      }
    }
  }
  title = title
    .trim()
    .split(/\r?\n/)[0]!
    .replace(/^#{1,6}\s+/, '')
    .replace(/\s+/g, ' ')
  return title.length > 100 ? title.slice(0, 100) + '…' : title || runDocument(run).name
}

export function canDeleteRun(run: WorkflowRun) {
  return (
    ['succeeded', 'failed', 'cancelled'].includes(run.status) &&
    !Object.values(run.nodes).some((node) => node.status === 'uncertain')
  )
}

export function durationLabel(run: WorkflowRun) {
  const seconds = elapsed(run) / 1000
  if (seconds < 60) return seconds.toFixed(1) + 's'
  const minutes = Math.floor(seconds / 60)
  return minutes + 'm ' + Math.floor(seconds % 60) + 's'
}

export function startedAtLabel(timestamp: number) {
  const date = new Date(timestamp)
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

/** 近期任务显示真实相对时间，完整开始时间仍可在记录页核对。 */
export function relativeStartLabel(timestamp: number) {
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000))
  const relative = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' })
  if (elapsedMinutes === 0) return '刚刚'
  if (elapsedMinutes < 60) return relative.format(-elapsedMinutes, 'minute')
  if (elapsedMinutes < 24 * 60) return relative.format(-Math.floor(elapsedMinutes / 60), 'hour')
  return relative.format(-Math.floor(elapsedMinutes / (24 * 60)), 'day')
}
