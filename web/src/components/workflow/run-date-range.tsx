import { useState } from 'react'
import { CalendarDays, ChevronDown } from 'lucide-react'
import { type DateRange } from 'react-day-picker'
import { zhCN } from 'react-day-picker/locale'
import { Calendar } from '../ui/calendar.tsx'
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover.tsx'
import { Button } from '../ui/button.tsx'

const formatDate = (date: Date) =>
  new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    date,
  )

/** 以本地整天过滤；下一天零点减 1ms 可兼容夏令时切换。 */
export function dateRangeBounds(range?: DateRange) {
  if (!range?.from || !range.to) return {}
  const from = new Date(range.from.getFullYear(), range.from.getMonth(), range.from.getDate())
  const to = new Date(range.to.getFullYear(), range.to.getMonth(), range.to.getDate() + 1)
  if (to.getTime() <= from.getTime()) return {}
  return { from: from.getTime(), to: to.getTime() - 1 }
}

export function RunDateRange({
  id,
  value,
  onChange,
}: {
  id?: string
  value: DateRange | undefined
  onChange: (value: DateRange | undefined) => void
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<DateRange | undefined>(value)
  const today = new Date()
  const [month, setMonth] = useState(value?.from ?? today)
  const label =
    value?.from && value.to
      ? formatDate(value.from) + ' – ' + formatDate(value.to)
      : '请选择日期范围'
  const selectRecent = (days: number) => {
    const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + 1)
    setDraft({ from, to: today })
    setMonth(from)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setDraft(value)
          setMonth(value?.from ?? today)
        }
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          id={id}
          aria-label="运行日期范围"
          className="h-9 w-full min-w-0 justify-start font-normal"
        >
          <CalendarDays className="text-muted-foreground" />
          <span className="truncate">{label}</span>
          <ChevronDown className="ml-auto text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="w-auto max-w-[calc(100vw-24px)] space-y-2 p-2"
        aria-label="选择运行日期范围"
      >
        <div className="flex items-center gap-1 px-1">
          <Button type="button" variant="ghost" size="sm" onClick={() => selectRecent(1)}>
            今天
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => selectRecent(7)}>
            近7天
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => selectRecent(30)}>
            近30天
          </Button>
        </div>
        <Calendar
          locale={zhCN}
          formatters={{
            formatMonthDropdown: (date) =>
              new Intl.DateTimeFormat('zh-CN', { month: 'long' }).format(date),
          }}
          labels={{
            labelNext: () => '下个月',
            labelPrevious: () => '上个月',
            labelMonthDropdown: () => '选择月份',
            labelYearDropdown: () => '选择年份',
            labelDayButton: (date) => formatDate(date),
          }}
          mode="range"
          captionLayout="dropdown"
          month={month}
          onMonthChange={setMonth}
          selected={draft}
          onSelect={setDraft}
          startMonth={new Date(today.getFullYear() - 100, 0)}
          endMonth={new Date(today.getFullYear(), today.getMonth())}
          disabled={{ after: today }}
          className="bg-transparent p-1"
          autoFocus
        />
        <p className="px-1 text-xs text-muted-foreground" aria-live="polite">
          {draft?.from
            ? formatDate(draft.from) +
              (draft.to ? ' – ' + formatDate(draft.to) : ' – 请选择结束日期')
            : '选择开始与结束日期'}
        </p>
        <div className="flex justify-end gap-2 border-t p-1 pt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              onChange(undefined)
              setOpen(false)
            }}
          >
            清除日期
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={dateRangeBounds(draft).from === undefined}
            onClick={() => {
              onChange(draft)
              setOpen(false)
            }}
          >
            应用日期
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
