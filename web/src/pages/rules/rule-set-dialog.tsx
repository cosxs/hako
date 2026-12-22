import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'

import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { NativeRuleList } from '@/components/rules/rule-matches'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { validHours } from '@/lib/duration'
import { effectToast, untilApplied } from '@/lib/hako'
import { headlessMatches, headlessRulesError } from '@/lib/headless-rules'
import { label, type Profile } from '@/lib/policy'
import { routeHttpClientChoices } from '@/lib/rules'
import {
  inferRuleSetFormat,
  RULE_SET_FORMATS,
  ruleSets,
  ruleSetValues,
  saveRuleSet,
  type RuleSetValues,
  type SetItem,
} from '@/lib/rule-sets'

const types = { remote: 'remote', local: 'local', inline: 'inline' }
const width = 'w-full @min-[20rem]:w-[calc(100%-10rem)]'
const absolutePath = (value: string) => value.startsWith('/') && value.length > 1 && !/[\r\n]/.test(value)

export function RuleSetDialog({ profile: initialProfile, section, onOpenChange }: { profile: Profile; section: SetItem | null; onOpenChange: (open: boolean) => void }) {
  const [profile] = useState(initialProfile)
  const queryClient = useQueryClient()
  const others = ruleSets(profile)
    .filter((set) => set !== section)
    .map(label)
  const clients = routeHttpClientChoices(profile)

  const mutation = useMutation({
    mutationFn: (values: RuleSetValues) => untilApplied(() => saveRuleSet(profile, section, values)),
    onSuccess: ({ effect }) => {
      effectToast(section ? '已保存规则集' : '已添加规则集', effect)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
      onOpenChange(false)
    },
    onError: (error: Error) => toast.error(`保存失败：${error.message}`),
  })

  const schema = z
    .object({
      tag: z.string(),
      type: z.enum(['remote', 'local', 'inline']),
      format: z.string(),
      url: z.string(),
      path: z.string(),
      rules: z.custom<RuleSetValues['rules']>(),
      initial_path: z.string(),
      update_interval: z.string(),
      http_client: z.string(),
    })
    .superRefine((value, context) => {
      const fail = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message })
      const tag = value.tag.trim()
      if (!tag) fail('tag', '请填写规则集标签')
      else if (others.includes(tag)) fail('tag', '该标签已被使用')
      if (value.type === 'inline') {
        const error = headlessRulesError(value.rules)
        if (error) fail('rules', error)
        return
      }
      const remote = value.type === 'remote'
      const source = (remote ? value.url : value.path).trim()
      if (remote) {
        if (!/^https?:\/\/\S+$/i.test(source) || !URL.canParse(source)) fail('url', '请填写有效的 HTTP 或 HTTPS 地址')
        const initial = value.initial_path.trim()
        if (initial && !absolutePath(initial)) fail('initial_path', '请填写初始规则集文件的绝对路径')
        if (!validHours(value.update_interval)) fail('update_interval', '请填写大于 0 的小时数')
      } else if (!absolutePath(source)) {
        fail('path', '请填写本地规则集文件的绝对路径')
      }
      if (!Object.hasOwn(RULE_SET_FORMATS, value.format)) fail('format', '请选择规则集格式')
      else if (!value.format && source && !inferRuleSetFormat(source)) {
        fail('format', '无法从文件扩展名识别格式，请选择 binary 或 source')
      }
    })

  const form = useForm({
    defaultValues: ruleSetValues(section),
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => mutation.mutate(value),
  })

  const type = useStore(form.store, (state) => state.values.type)
  const invalid = (meta: { isTouched: boolean; isValid: boolean }) => meta.isTouched && !meta.isValid

  const option = (name: Exclude<keyof RuleSetValues, 'rules'>, choices?: Record<string, string>) => (
    <form.Field key={name} name={name}>
      {(field) => (
        <OptionField id={`rule-set-${name}`} label={name} width={width} choices={choices}
          value={name === 'http_client' ? field.state.value || clients.inherited : field.state.value}
          clearLabel={name === 'http_client' && field.state.value ? '清空 http_client' : undefined}
          unit={name === 'update_interval' ? '小时' : undefined}
          inputType={name === 'update_interval' ? 'number' : undefined}
          invalid={invalid(field.state.meta)} error={field.state.meta.errors[0]?.message}
          onChange={(next) => field.handleChange(String(next))} />
      )}
    </form.Field>
  )

  return (
    <Dialog open onOpenChange={onOpenChange}>
      {/* framed as the rule dialogs, of one column: the fields scroll
          between the title and the buttons */}
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            form.handleSubmit()
          }}
        >
          <DialogHeader className="border-b px-6 pt-5 pb-3.5">
            <DialogTitle>{section ? '编辑规则集' : '新增规则集'}</DialogTitle>
            <DialogDescription className="sr-only">保存后立即生效。</DialogDescription>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
            <FieldSection title="规则集" action={<SingBoxDocs page="rule-set" />}>
              {option('type', types)}
              {option('tag')}
              {type !== 'inline' && option('format', RULE_SET_FORMATS)}
              {type === 'local' && option('path')}
              {type === 'remote' && (
                <>
                  {option('url')}
                  {option('initial_path')}
                  {option('http_client', clients.items)}
                  {option('update_interval')}
                </>
              )}
            </FieldSection>
            {type === 'inline' && (
              <form.Field name="rules">
                {(field) => {
                  const rules = field.state.value
                  const error = !rules ? headlessRulesError(rules) : invalid(field.state.meta) && field.state.meta.errors[0]?.message
                  return (
                    <>
                      {rules && <NativeRuleList headless profile={profile} matches={headlessMatches}
                        value={rules} onChange={field.handleChange} invalid={!!error} />}
                      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    </>
                  )
                }}
              </form.Field>
            )}
          </div>

          <DialogFooter className="border-t px-6 py-3.5">
            <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Spinner />}
              保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
