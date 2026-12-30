import type { ReactNode } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select.tsx'
import { cn } from '../../lib/utils.ts'

/** 表单选择字段统一使用 Radix Select。编码保留空选项语义，不改变业务值。 */
export function SelectField({
  id,
  value,
  onValueChange,
  children,
  disabled,
  className,
  containerClassName,
  size = 'default',
  'aria-label': label,
  title,
}: {
  id?: string
  value: string | number
  onValueChange: (value: string) => void
  children: ReactNode
  disabled?: boolean
  className?: string
  containerClassName?: string
  size?: 'sm' | 'default'
  'aria-label'?: string
  title?: string
}) {
  return (
    <div className={cn('w-fit min-w-0 max-w-full', containerClassName)}>
      <Select
        value={'v:' + value}
        onValueChange={(next) => onValueChange(next.slice(2))}
        disabled={disabled}
      >
        <SelectTrigger
          id={id}
          aria-label={label}
          title={title}
          size={size}
          className={cn('w-full max-w-full bg-card', className)}
        >
          <SelectValue placeholder="请选择" />
        </SelectTrigger>
        <SelectContent position="popper" align="start">
          {children}
        </SelectContent>
      </Select>
    </div>
  )
}
export function SelectOption({
  value,
  children,
  disabled,
}: {
  value: string | number
  children?: ReactNode
  disabled?: boolean
}) {
  return (
    <SelectItem value={'v:' + value} data-value={String(value)} disabled={disabled}>
      {children ?? String(value)}
    </SelectItem>
  )
}
