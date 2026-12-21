import { revalidateLogic, useForm } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { standardConditions, type ConditionOptions } from '@/lib/conditions'
import { dnsConfigServerChoices } from '@/lib/dns-rule-data'
import { effectToast, untilApplied } from '@/lib/hako'
import type { Profile, Subscription } from '@/lib/policy'
import { routeActionErrors, routeActionValues, type RouteActionValues } from '@/lib/route-actions'
import {
  logicalMode,
  outboundChoice,
  outboundChoices,
  saveLogicalRule,
  saveStandardRule,
  subrulesOf,
  type RouteRuleValues,
  type RuleKind,
} from '@/lib/rules'
import { routeMatches } from '@/lib/rule-matches'
import type { UciSection } from '@/lib/uci'
import { ConditionList } from '@/pages/rules/condition-list'
import { FieldRow, FieldSection, SwitchRow } from '@/pages/rules/form'
import { SubruleList } from '@/pages/rules/rule-matches'
import { RouteActionFields } from '@/pages/rules/route-action-fields'

const MODES = { and: 'AND', or: 'OR' }

function matchRows(profile: Profile, section: UciSection | null): ConditionOptions[] {
  if (!section) return []
  if (section.type !== 'logical') return standardConditions(section)
  return subrulesOf(profile, section).map((sub) => {
    const row: ConditionOptions = {}
    for (const key of Object.keys(sub)) if (!key.startsWith('.') && key !== 'rule') row[key] = sub[key]
    return row
  })
}

export function RuleDialog({
  kind,
  profile,
  subscriptions,
  section,
  insertBefore,
  onOpenChange,
}: {
  kind: RuleKind
  profile: Profile
  subscriptions: Subscription[]
  section: UciSection | null
  insertBefore?: string
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const logical = kind === 'logical'
  const save = logical ? saveLogicalRule : saveStandardRule
  const mutation = useMutation({
    mutationFn: (values: RouteRuleValues) => untilApplied(() => save(profile, section, values, insertBefore)),
    onSuccess: ({ effect }) => {
      effectToast(section ? '已保存规则' : '已添加规则', effect)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
      onOpenChange(false)
    },
    onError: (error: Error) => toast.error(`保存失败：${error.message}`),
  })

  const outbound = section ? outboundChoice(profile, subscriptions, section)
    : (outboundChoices(profile, subscriptions, '')[0]?.items[0]?.[0] ?? '')
  const servers = dnsConfigServerChoices(profile)

  const form = useForm({
    defaultValues: {
      mode: (section ? logicalMode(section) : 'and') as RouteRuleValues['mode'],
      invert: section?.invert === '1',
      action: routeActionValues(section, outbound),
      comment: typeof section?.comment === 'string' ? section.comment : '',
      conditions: matchRows(profile, section),
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        mode: z.enum(['and', 'or']),
        invert: z.boolean(),
        action: z.custom<RouteActionValues>().refine((value) => !Object.keys(routeActionErrors(value)).length),
        comment: z.string(),
        conditions: z.array(z.record(z.string(), z.union([z.string(), z.array(z.string())]))).min(logical ? 1 : 0),
      }),
    },
    onSubmit: ({ value }) => mutation.mutate(value),
  })

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[960px]">
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            form.handleSubmit()
          }}
        >
          <DialogHeader className="border-b px-6 pt-5 pb-3.5">
            <DialogTitle>{section?.builtin ? '编辑内置路由规则' : `${section ? '编辑' : '新增'}${logical ? '逻辑规则' : '普通规则'}`}</DialogTitle>
            <DialogDescription className="sr-only">保存后立即生效。</DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <div className="grid items-start gap-6 md:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-5">
                {logical && (
                  <FieldSection title="规则">
                    <form.Field name="mode">
                      {(field) => (
                        <FieldRow label="运算符" htmlFor="rule-mode">
                          <Select items={MODES} value={field.state.value} onValueChange={(next) => field.handleChange(next as RouteRuleValues['mode'])}>
                            <SelectTrigger id="rule-mode" className="w-full bg-background font-mono text-[13px]">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Object.entries(MODES).map(([value, text]) => (
                                <SelectItem key={value} value={value} className="font-mono text-[13px]">
                                  {text}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </FieldRow>
                      )}
                    </form.Field>
                  </FieldSection>
                )}

                <form.Field name="conditions">
                  {(field) => {
                    const props = {
                      profile,
                      choices: { dns_server_address: servers, dns_search_domain: servers },
                      value: field.state.value,
                      invalid: field.state.meta.isTouched && !field.state.meta.isValid,
                      onChange: field.handleChange,
                    }
                    return logical
                      ? <SubruleList {...props} routeSections matches={routeMatches} />
                      : <ConditionList {...props} />
                  }}
                </form.Field>

                <FieldSection title="选项">
                  <form.Field name="invert">
                    {(field) => <SwitchRow id="rule-invert" label="反向匹配" checked={field.state.value} onCheckedChange={field.handleChange} />}
                  </form.Field>
                </FieldSection>

                <FieldSection title="杂项">
                  <form.Field name="comment">
                    {(field) => (
                      <FieldRow label="注释" htmlFor="rule-comment">
                        <Input id="rule-comment" className="bg-background" value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} />
                      </FieldRow>
                    )}
                  </form.Field>
                </FieldSection>
              </div>
              <div className="@container flex min-w-0 flex-col gap-5">
                <form.Field name="action">
                  {(field) => (
                    <RouteActionFields profile={profile} subscriptions={subscriptions}
                      value={field.state.value} onChange={field.handleChange}
                      invalid={field.state.meta.isTouched && !field.state.meta.isValid} />
                  )}
                </form.Field>
              </div>
            </div>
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
