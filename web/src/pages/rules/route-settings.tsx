import { revalidateLogic, useForm } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'

import { ChoiceSelect } from '@/components/choice-select'
import { DomainResolverDialog } from '@/components/dial-fields'
import { FieldPair, FieldRow, FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { FieldsDialogRow } from '@/components/fields-dialog'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { resolverErrors } from '@/lib/dial'
import { domainResolverChoices } from '@/lib/dns-choices'
import { effectToast, untilApplied } from '@/lib/hako'
import type { Profile } from '@/lib/policy'
import {
  routeAdvancedErrors, routeHttpClientChoices, routeValues, saveRoute,
  type RouteAdvancedValues, type RouteValues,
} from '@/lib/rules'
import { OutboundSelect } from '@/pages/rules/outbound-select'

function AdvancedRouteFields({ value, onChange, errors }: {
  value: RouteAdvancedValues
  onChange: (next: RouteAdvancedValues) => void
  errors?: Record<string, string>
}) {
  const row = (key: keyof RouteAdvancedValues, label: string) => (
    <OptionField
      id={`route-${key.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}`}
      label={label}
      value={value[key]}
      itemLabel="文件"
      inputProps={{ disabled: key === 'defaultInterface' && value.autoDetectInterface, autoComplete: 'off', spellCheck: false }}
      invalid={!!errors?.[key]}
      error={errors?.[key]}
      onChange={(next) => onChange({ ...value, [key]: next })}
    />
  )

  return (
    <FieldSection title="路由" action={<SingBoxDocs page="route" />}>
      <FieldPair>{row('autoDetectInterface', 'auto_detect_interface')}{row('defaultInterface', 'default_interface')}</FieldPair>
      <FieldPair>{row('findProcess', 'find_process')}{row('findNeighbor', 'find_neighbor')}</FieldPair>
      <FieldPair>{row('defaultMark', 'default_mark')}{row('leaseFiles', 'dhcp_lease_files')}</FieldPair>
    </FieldSection>
  )
}

export function RouteSettings({ profile }: { profile: Profile }) {
  const values = routeValues(profile)
  return (
    <div className="grid w-full max-w-[1120px] gap-6 xl:grid-cols-2">
      <RouteForm key={profile.revision} profile={profile} values={values} />
    </div>
  )
}

function RouteForm({ profile, values }: { profile: Profile; values: RouteValues }) {
  const queryClient = useQueryClient()

  const save = useMutation({
    mutationFn: (next: RouteValues) => untilApplied(() => saveRoute(profile, next)),
    onSuccess: ({ effect }) => {
      effectToast('已保存路由设置', effect)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (error: Error) => toast.error(`保存失败：${error.message}`),
  })

  const clients = routeHttpClientChoices(profile)
  const resolvers = domainResolverChoices(profile)

  const { final, httpClient, domainResolver, resolverFields, ...advanced } = values
  const form = useForm({
    defaultValues: { final, httpClient, domainResolver, resolverFields, advanced },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        final: z.string(),
        advanced: z.custom<RouteAdvancedValues>().refine((value) => !Object.keys(routeAdvancedErrors(value)).length),
        httpClient: z.string(),
        domainResolver: z.string(),
        resolverFields: z.custom<RouteValues['resolverFields']>().refine((value) => !!value && !Object.keys(resolverErrors(value)).length),
      }),
    },
    onSubmit: ({ value: { advanced, ...basic } }) => save.mutate({ ...basic, ...advanced }),
  })

  const invalid = (meta: { isTouched: boolean; isValid: boolean }) => meta.isTouched && !meta.isValid

  return (
    <form
      noValidate
      className="flex w-full min-w-0 max-w-xl flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        form.handleSubmit()
      }}
    >
      <FieldSection title="路由" action={<SingBoxDocs page="route" />}>
        <form.Field name="final">
          {(field) => (
            <FieldRow label="final" htmlFor="route-final" responsive>
              <OutboundSelect
                id="route-final"
                profile={profile}
                target="final"
                value={field.state.value}
                invalid={invalid(field.state.meta)}
                onChange={field.handleChange}
              />
            </FieldRow>
          )}
        </form.Field>
        <form.Field name="httpClient">
          {(field) => (
            <FieldRow label="default_http_client" htmlFor="route-http-client" responsive>
              <ChoiceSelect
                id="route-http-client"
                items={clients.items}
                disabled={clients.disabled}
                placeholder={field.state.value || clients.placeholder}
                value={Object.hasOwn(clients.items, field.state.value) ? field.state.value : ''}
                onChange={field.handleChange}
              />
            </FieldRow>
          )}
        </form.Field>
        <form.Field name="domainResolver">
          {(field) => (
            <FieldRow label="default_domain_resolver" htmlFor="route-domain-resolver" responsive>
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <ChoiceSelect id="route-domain-resolver" items={resolvers} value={field.state.value} onChange={field.handleChange} />
                </div>
                {field.state.value && (
                  <form.Field name="resolverFields">
                    {(options) => options.state.value && (
                      <DomainResolverDialog id="route-domain-resolver-fields" value={options.state.value} onChange={options.handleChange} />
                    )}
                  </form.Field>
                )}
              </div>
            </FieldRow>
          )}
        </form.Field>
        <form.Field name="advanced">
          {(field) => (
            <FieldsDialogRow
              id="route-advanced"
              compact
              label="高级配置"
              value={field.state.value}
              onChange={field.handleChange}
              invalid={invalid(field.state.meta)}
              validate={routeAdvancedErrors}
            >
              {(fields) => <AdvancedRouteFields {...fields} />}
            </FieldsDialogRow>
          )}
        </form.Field>
      </FieldSection>

      <div className="flex justify-end">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <Spinner />}
          保存
        </Button>
      </div>
    </form>
  )
}
