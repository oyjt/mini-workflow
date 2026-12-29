import { NativeSelect, NativeSelectOption } from '../ui/native-select.tsx'
import { Input } from '../ui/input.tsx'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import {
  agentConfigSchema,
  assertionSchema,
  bindingSchema,
  type Assertion,
  verifyConfigSchema,
} from '../../../../studio/agent.ts'
import { pathSchema } from '../../../../src/schema.ts'
import type { StudioNode } from '../../lib/adapter.ts'
import { Button } from '../ui/button.tsx'
import { useEditorStore } from '../../stores/editor-store.ts'

const control = 'w-full bg-background text-xs md:text-xs'
type AgentConfig = z.infer<typeof agentConfigSchema>
type VerifyConfig = z.infer<typeof verifyConfigSchema>
type Binding = z.infer<typeof bindingSchema>
type JsonPath = z.infer<typeof pathSchema>
const unique = (prefix: string, names: string[]) => {
  let n = 1
  while (names.includes(prefix + n)) n++
  return prefix + n
}
function replace<T>(list: T[], index: number, item: T) {
  return list.map((value, i) => (i === index ? item : value))
}
function remove<T>(list: T[], index: number) {
  return list.filter((_, i) => i !== index)
}

/** 文本临时草稿在 blur 时提交；验证失败保留编辑值与提示，不污染已保存配置或历史。 */
function Field({
  label,
  value,
  onCommit,
  list,
  placeholder,
}: {
  label: string
  value: string
  onCommit: (raw: string) => void
  list?: string
  placeholder?: string
}) {
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState('')
  useEffect(() => {
    setDraft(value)
    setError('')
  }, [value])
  return (
    <label className="block space-y-1 text-xs">
      {label}
      <Input
        className={control + ' h-8 px-2'}
        aria-label={label}
        aria-invalid={Boolean(error)}
        list={list}
        placeholder={placeholder}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value)
          setError('')
        }}
        onBlur={() => {
          if (draft === value) {
            setError('')
            return
          }
          try {
            onCommit(draft)
            setError('')
          } catch (error) {
            setError(error instanceof Error ? error.message : '无效配置')
            useEditorStore.getState().setError('请修正无效配置；切换节点或标签将舍弃此未提交草稿')
          }
        }}
      />
      {error && (
        <span role="alert" className="block break-all text-destructive">
          {error}
        </span>
      )}
    </label>
  )
}
function formatPath(path: JsonPath) {
  return path.every(
    (segment) =>
      typeof segment === 'number' || (/^[\w-]+$/.test(segment) && !/^\d+$/.test(segment)),
  )
    ? path.join('.')
    : JSON.stringify(path)
}
function parsePath(raw: string) {
  const text = raw.trim()
  return pathSchema.parse(
    !text
      ? []
      : text.startsWith('[')
        ? JSON.parse(text)
        : text.split('.').map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment)),
  )
}
function PathField({
  label,
  value,
  onChange,
  options = [],
}: {
  label: string
  value: JsonPath
  onChange: (path: JsonPath) => void
  options?: string[]
}) {
  const list = 'path-' + label.replace(/\s/g, '-')
  return (
    <>
      <Field
        label={label}
        value={formatPath(value)}
        onCommit={(raw) => onChange(parsePath(raw))}
        list={list}
        placeholder="如 text 或 structured.summary；留空表示整体"
      />
      <datalist id={list}>
        {options.map((option) => (
          <NativeSelectOption key={option} value={option} />
        ))}
      </datalist>
    </>
  )
}
function parentPaths(parent?: StudioNode) {
  if (parent?.data.definition.executor === 'agent') {
    const config = agentConfigSchema.safeParse(parent.data.definition.config ?? {}).data
    return [
      'text',
      'model',
      'usage',
      'finishReason',
      'tools',
      'toolResults',
      ...(config?.outputFields.map((field) => 'structured.' + field.name) ?? []),
    ]
  }
  return parent?.data.definition.executor === 'read-webpage'
    ? ['text', 'title', 'url', 'provider', 'truncated', 'task', 'sourceNote']
    : []
}
export function AgentFields({
  config,
  parents,
  commit,
}: {
  config: AgentConfig
  parents: StudioNode[]
  commit: (config: AgentConfig) => void
}) {
  const bindings = (value: Binding[]) =>
    commit(agentConfigSchema.parse({ ...config, bindings: value }))
  const fields = (value: AgentConfig['outputFields']) =>
    commit(agentConfigSchema.parse({ ...config, outputFields: value }))
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h3 className="text-xs font-semibold">输入变量</h3>
        {config.bindings.map((binding, index) => (
          <div key={index} className="rounded-md border p-2 space-y-2">
            <Field
              label={'变量名 ' + (index + 1)}
              value={binding.name}
              onCommit={(name) => bindings(replace(config.bindings, index, { ...binding, name }))}
            />
            <label className="block text-xs">
              来源
              <NativeSelect
                size="sm"
                containerClassName="w-full"
                aria-label={'变量来源 ' + (index + 1)}
                className={control + ' mt-1'}
                value={binding.source === 'input' ? '' : binding.nodeId}
                onChange={(event) =>
                  bindings(
                    replace(
                      config.bindings,
                      index,
                      event.target.value
                        ? {
                            name: binding.name,
                            source: 'upstream',
                            nodeId: event.target.value,
                            path: [],
                          }
                        : { name: binding.name, source: 'input', path: [] },
                    ),
                  )
                }
              >
                <NativeSelectOption value="">工作流输入</NativeSelectOption>
                {parents.map((parent) => (
                  <NativeSelectOption key={parent.id} value={parent.id}>
                    {parent.data.meta.title}（{parent.id}）
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <PathField
              label={'变量路径 ' + (index + 1)}
              value={binding.path}
              options={
                binding.source === 'upstream'
                  ? parentPaths(parents.find((p) => p.id === binding.nodeId))
                  : []
              }
              onChange={(path) => bindings(replace(config.bindings, index, { ...binding, path }))}
            />
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              onClick={() => bindings(remove(config.bindings, index))}
            >
              删除变量 {index + 1}
            </Button>
          </div>
        ))}
        <Button
          size="sm"
          variant="outline"
          disabled={config.bindings.length >= 32}
          onClick={() =>
            bindings([
              ...config.bindings,
              {
                name: unique(
                  'input',
                  config.bindings.map((x) => x.name),
                ),
                source: 'input',
                path: [],
              },
            ])
          }
        >
          添加输入变量
        </Button>
      </section>
      <section className="space-y-2">
        <h3 className="text-xs font-semibold">结构化输出字段</h3>
        {config.outputFields.map((field, index) => (
          <div key={index} className="rounded-md border p-2 space-y-2">
            <Field
              label={'输出字段名 ' + (index + 1)}
              value={field.name}
              onCommit={(name) => fields(replace(config.outputFields, index, { ...field, name }))}
            />
            <Field
              label={'输出字段描述 ' + (index + 1)}
              value={field.description}
              onCommit={(description) =>
                fields(replace(config.outputFields, index, { ...field, description }))
              }
            />
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              onClick={() => fields(remove(config.outputFields, index))}
            >
              删除输出字段 {index + 1}
            </Button>
          </div>
        ))}
        <Button
          size="sm"
          variant="outline"
          disabled={config.outputFields.length >= 12}
          onClick={() =>
            fields([
              ...config.outputFields,
              {
                name: unique(
                  'field',
                  config.outputFields.map((x) => x.name),
                ),
                description: '产物描述',
              },
            ])
          }
        >
          添加输出字段
        </Button>
      </section>
    </div>
  )
}
const operations = {
  exists: '存在',
  non_empty: '非空',
  eq: '等于',
  contains: '包含',
  min_length: '最小长度',
  max_length: '最大长度',
} as const
function ruleWithOp(rule: Assertion, op: Assertion['op']): Assertion {
  return assertionSchema.parse({
    label: rule.label,
    path: rule.path,
    op,
    ...(['eq', 'contains'].includes(op)
      ? { value: '' }
      : ['min_length', 'max_length'].includes(op)
        ? { value: 0 }
        : {}),
  })
}
export function VerifyFields({
  config,
  parents,
  commit,
}: {
  config: VerifyConfig
  parents: StudioNode[]
  commit: (value: VerifyConfig) => void
}) {
  if (config.mode === 'judge') {
    const criteria = (value: string[]) =>
      commit(verifyConfigSchema.parse({ ...config, criteria: value }))
    return (
      <section className="space-y-2">
        <h3 className="text-xs font-semibold">逐项验收标准</h3>
        {config.criteria.map((item, index) => (
          <div key={index} className="space-y-1 rounded border p-2">
            <Field
              label={'验收标准 ' + (index + 1)}
              value={item}
              onCommit={(value) => criteria(replace(config.criteria, index, value))}
            />
            <Button
              variant="ghost"
              size="sm"
              disabled={config.criteria.length <= 1}
              onClick={() => criteria(remove(config.criteria, index))}
            >
              删除标准 {index + 1}
            </Button>
          </div>
        ))}
        <Button
          size="sm"
          variant="outline"
          disabled={config.criteria.length >= 12}
          onClick={() => criteria([...config.criteria, '产物满足本项要求'])}
        >
          添加验收标准
        </Button>
      </section>
    )
  }
  const assertions = (value: Assertion[]) =>
    commit(verifyConfigSchema.parse({ ...config, assertions: value }))
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold">确定性断言</h3>
      {config.assertions.map((rule, index) => {
        const update = (next: Assertion) => assertions(replace(config.assertions, index, next))
        const options = config.source
          ? parentPaths(parents.find((p) => p.id === config.source))
          : parents.length === 1
            ? parentPaths(parents[0])
            : parents.flatMap((p) => parentPaths(p).map((path) => p.id + '.' + path))
        return (
          <div className="space-y-2 rounded border p-2" key={index}>
            <Field
              label={'断言名称 ' + (index + 1)}
              value={rule.label}
              onCommit={(label) => update({ ...rule, label })}
            />
            <PathField
              label={'断言字段路径 ' + (index + 1)}
              value={rule.path}
              options={options}
              onChange={(path) => update({ ...rule, path })}
            />
            <label className="block text-xs">
              操作
              <NativeSelect
                size="sm"
                containerClassName="w-full"
                aria-label={'断言操作 ' + (index + 1)}
                className={control + ' mt-1'}
                value={rule.op}
                onChange={(e) => update(ruleWithOp(rule, e.target.value as Assertion['op']))}
              >
                {Object.entries(operations).map(([op, label]) => (
                  <NativeSelectOption key={op} value={op}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            {'value' in rule &&
              (rule.op === 'min_length' || rule.op === 'max_length' ? (
                <Field
                  label={'期望长度 ' + (index + 1)}
                  value={String(rule.value)}
                  onCommit={(raw) => update(assertionSchema.parse({ ...rule, value: Number(raw) }))}
                />
              ) : (
                <>
                  <label className="block text-xs">
                    值类型
                    <NativeSelect
                      size="sm"
                      containerClassName="w-full"
                      className={control + ' mt-1'}
                      value={
                        rule.value === null
                          ? 'null'
                          : typeof rule.value === 'object'
                            ? 'json'
                            : typeof rule.value
                      }
                      onChange={(e) =>
                        update(
                          assertionSchema.parse({
                            ...rule,
                            value:
                              e.target.value === 'number'
                                ? 0
                                : e.target.value === 'boolean'
                                  ? false
                                  : e.target.value === 'null'
                                    ? null
                                    : e.target.value === 'json'
                                      ? {}
                                      : '',
                          }),
                        )
                      }
                    >
                      <NativeSelectOption value="string">文本</NativeSelectOption>
                      <NativeSelectOption value="number">数字</NativeSelectOption>
                      <NativeSelectOption value="boolean">布尔值</NativeSelectOption>
                      <NativeSelectOption value="null">空值</NativeSelectOption>
                      <NativeSelectOption value="json">JSON 对象/数组</NativeSelectOption>
                    </NativeSelect>
                  </label>
                  {rule.value !== null && (
                    <Field
                      label={'期望值 ' + (index + 1)}
                      value={
                        typeof rule.value === 'string' ? rule.value : JSON.stringify(rule.value)
                      }
                      onCommit={(raw) =>
                        update(
                          assertionSchema.parse({
                            ...rule,
                            value: typeof rule.value === 'string' ? raw : JSON.parse(raw),
                          }),
                        )
                      }
                    />
                  )}
                </>
              ))}
            <Button
              variant="ghost"
              size="sm"
              disabled={config.assertions.length <= 1}
              onClick={() => assertions(remove(config.assertions, index))}
            >
              删除断言 {index + 1}
            </Button>
          </div>
        )
      })}
      <Button
        size="sm"
        variant="outline"
        disabled={config.assertions.length >= 20}
        onClick={() =>
          assertions([...config.assertions, { label: '产物不能为空', path: [], op: 'non_empty' }])
        }
      >
        添加断言
      </Button>
    </section>
  )
}
