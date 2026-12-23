import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'

import { StackedField } from '@/components/fields'
import { KeyedListInput } from '@/components/keyed-list-input'
import { ConditionFields } from '@/components/rules/condition-fields'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import {
  addressGroup, addressGroupError, addressGroups, addressMap, addressValues, DNS_SERVER_MAPS,
  validAddress, validInterfaceName, validSearchDomain,
} from '@/lib/address-conditions'
import { CONDITIONS, conditionKeys, conditionValue, conditionRows, conditionValues, inboundChoices, initialValue, MATCH_SOURCE, validCondition, type ConditionChoices, type ConditionOptions } from '@/lib/conditions'
import { RCODE_ERROR } from '@/lib/dns-rcode'
import { devicesQuery, statusQuery } from '@/api/runtime'
import type { Profile } from '@/lib/profile'
import { deviceQuery } from '@/api/config'

// One condition in the current rule draft. Inversion belongs to the whole rule.
export function ConditionDialog({
  profile,
  groups,
  choices,
  options,
  onDone,
  onOpenChange,
}: {
  profile: Profile
  groups: string[][]
  choices?: ConditionChoices
  options: ConditionOptions | null
  onDone: (options: ConditionOptions) => void
  onOpenChange: (open: boolean) => void
}) {
  const startKey = options ? conditionKeys(options)[0] : groups.flat().includes('domain_suffix') ? 'domain_suffix' : groups[0][0]
  function initialGroups(key: string) {
    const existing = addressGroups(options?.[key])
    if (existing.length) return existing
    const first = Object.keys(choices?.[key] ?? {})[0] ?? ''
    return [{ key: first, values: [] }]
  }

  const form = useForm({
    defaultValues: {
      key: startKey,
      value: options ? conditionRows(startKey, options) : initialValue(startKey, choices),
      entries: initialGroups(startKey),
      matchSource: options?.[MATCH_SOURCE] === true,
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z
        .object({ key: z.string(), value: z.array(z.string()), entries: z.array(addressGroup), matchSource: z.boolean() })
        .superRefine(({ key, value, entries }, ctx) => {
          if (CONDITIONS[key].kind === 'map') {
            const error = addressGroupError(entries, key, choices?.[key])
            if (error) ctx.addIssue({ code: 'custom', path: ['entries'], message: error })
            return
          }
          const items = choices?.[key]
          if (!validCondition(profile, key, value) || (items && value.some((v) => !Object.hasOwn(items, v)))) {
            const message = key === 'response_rcode' ? RCODE_ERROR
              : key === 'preferred_by' ? '请选择支持 preferred_by 的有效项'
              : key === 'default_interface_address' ? '请填写有效的 IP 地址或 CIDR 前缀' : '请填写有效的匹配值'
            ctx.addIssue({ code: 'custom', path: ['value'], message })
          }
        }),
    },
    onSubmit: ({ value }) => {
      const next = { ...options }
      delete next[startKey]
      delete next[MATCH_SOURCE]
      delete next.invert
      next[value.key] = CONDITIONS[value.key].kind === 'map'
        ? addressMap(value.entries)
        : conditionValue(value.key, conditionValues(value.key, value.value))
      if (value.key === 'rule_set' && value.matchSource) next[MATCH_SOURCE] = true
      onDone(next)
      onOpenChange(false)
    },
  })
  const key = useStore(form.store, (state) => state.values.key)
  const devices = useQuery({ ...devicesQuery, enabled: key === 'interface_address' })
  const inbounds = useQuery({ ...deviceQuery, enabled: key === 'inbound' })
  const status = useQuery({ ...statusQuery, enabled: key === 'inbound' || key === 'clash_mode', staleTime: 5000 })
  const dynamicChoices = { ...choices }
  if (key === 'inbound' && inbounds.data) {
    dynamicChoices.inbound = inboundChoices([...inbounds.data.items, ...profile.endpointRefs.filter(s => s.extra.enabled)], status.data?.takeover.dns?.tag)
  }
  if (key === 'clash_mode' && status.data) {
    const modes = status.data.clash_api?.modes ?? []
    dynamicChoices.clash_mode = Object.fromEntries(modes.map(mode => [mode, mode]))
  }
  const dns = DNS_SERVER_MAPS.includes(key)
  const servers = dns ? choices?.[key] : undefined

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            event.stopPropagation()
            form.handleSubmit()
          }}
        >
          <DialogHeader>
            <DialogTitle>{options ? '编辑条件' : '添加条件'}</DialogTitle>
            <DialogDescription className="sr-only">保存规则时一并保存。</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <form.Field name="key">
              {(keyField) => (
                <form.Field name="value">
                  {(field) => (
                    <>
                      <ConditionFields
                        profile={profile}
                        groups={groups}
                        dynamicChoices={dynamicChoices}
                        id="condition"
                        type={keyField.state.value}
                        value={field.state.value}
                        invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                        onTypeChange={(key) => {
                          if (key === keyField.state.value) return
                          keyField.handleChange(key)
                          field.handleChange(initialValue(key, choices))
                          if (CONDITIONS[key].kind === 'map') form.setFieldValue('entries', initialGroups(key))
                        }}
                        onValueChange={field.handleChange}
                      />
                      {field.state.meta.isTouched && !field.state.meta.isValid && (
                        <p role="alert" className="text-xs text-destructive">{field.state.meta.errors[0]?.message}</p>
                      )}
                    </>
                  )}
                </form.Field>
              )}
            </form.Field>
            {CONDITIONS[key].kind === 'map' && (
              <form.Field name="entries">
                {(field) => {
                  const invalid = field.state.meta.isTouched && !field.state.meta.isValid
                  return (
                    <StackedField label="值" htmlFor={`condition-${key}-key-0`}>
                      <KeyedListInput
                        id={`condition-${key}`}
                        keyLabel={dns ? 'DNS 服务器' : '接口'}
                        itemLabel={key === 'dns_search_domain' ? '搜索域' : '地址段'}
                        choices={servers}
                        suggestions={dns ? undefined : [...(devices.data ?? []), ['lo', 'lo']]}
                        value={field.state.value} onChange={field.handleChange}
                        invalid={invalid}
                        validKey={servers ? (name) => Object.hasOwn(servers, name) : validInterfaceName}
                        validItem={(item) => addressValues([item]).every(key === 'dns_search_domain' ? validSearchDomain : validAddress)}
                      />
                      {invalid && <p role="alert" className="text-xs text-destructive">{field.state.meta.errors[0]?.message}</p>}
                    </StackedField>
                  )
                }}
              </form.Field>
            )}
            <form.Subscribe selector={(state) => state.values.key}>
              {(key) =>
                key === 'rule_set' && (
                  <form.Field name="matchSource">
                    {(field) => (
                      <Field orientation="horizontal">
                        <FieldLabel htmlFor="condition-match-source" className="min-w-0 font-mono text-[13px] [overflow-wrap:anywhere]">
                          {MATCH_SOURCE}
                        </FieldLabel>
                        <Switch id="condition-match-source" checked={field.state.value} onCheckedChange={field.handleChange} />
                      </Field>
                    )}
                  </form.Field>
                )
              }
            </form.Subscribe>
          </FieldGroup>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit">{options ? '完成' : '添加'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
