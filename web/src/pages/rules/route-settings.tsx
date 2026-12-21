import { revalidateLogic, useForm } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'

import { ChoiceSelect } from '@/components/choice-select'
import { DomainResolverDialog } from '@/components/client-fields'
import { ListField } from '@/components/list-input'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { resolverErrors } from '@/lib/client-fields'
import { effectToast, untilApplied } from '@/lib/hako'
import { label, type Profile, type Subscription } from '@/lib/policy'
import { domainResolvers, httpClients, outboundChoices, routeValues, saveRoute, type RouteValues } from '@/lib/rules'
import { SingBoxDocs } from '@/pages/core/fields'
import { FieldRow, FieldSection, OutboundSelect, SwitchRow } from '@/pages/rules/form'

const validLeaseRow = (row: string) => row.split(/[\s,]+/).every((file) => !file || file.startsWith('/'))

// the route of the profile besides its rules and rule sets, as sing-box has
// it: where what matches no rule goes, and what the router needs to route.
// Saved together, as the settings page is
export function RouteSettings({ profile, subscriptions }: { profile: Profile; subscriptions: Subscription[] }) {
  const values = routeValues(profile, subscriptions)
  // a form of the route read, again once it is saved
  return <RouteForm key={JSON.stringify(values)} profile={profile} subscriptions={subscriptions} values={values} />
}

function RouteForm({ profile, subscriptions, values }: { profile: Profile; subscriptions: Subscription[]; values: RouteValues }) {
  const queryClient = useQueryClient()

  const save = useMutation({
    mutationFn: (next: RouteValues) => untilApplied(() => saveRoute(profile, next)),
    onSuccess: ({ effect }) => {
      effectToast('已保存路由设置', effect)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (error: Error) => toast.error(`保存失败：${error.message}`),
  })

  // the empty choice is sing-box's own: the first http client, when there is one
  const clients: Record<string, string> = Object.fromEntries([
    ['', httpClients(profile).length ? '第一个 HTTP 客户端' : '未定义 HTTP 客户端'],
    ...httpClients(profile).map((client) => [client['.name'], label(client)]),
  ])
  const resolvers: Record<string, string> = Object.fromEntries(domainResolvers(profile).map((server) => [server['.name'], label(server)]))

  const form = useForm({
    defaultValues: values,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        final: z.string(),
        findProcess: z.boolean(),
        findNeighbor: z.boolean(),
        leaseFiles: z.array(z.string()).refine((rows) => rows.every(validLeaseRow)),
        httpClient: z.string(),
        domainResolver: z.string(),
        resolverFields: z.custom<RouteValues['resolverFields']>().refine((value) => !!value && !Object.keys(resolverErrors(value)).length),
      }),
    },
    onSubmit: ({ value }) => save.mutate(value),
  })

  const invalid = (meta: { isTouched: boolean; isValid: boolean }) => meta.isTouched && !meta.isValid

  return (
    <form
      noValidate
      className="flex w-full max-w-[720px] flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        form.handleSubmit()
      }}
    >
      <FieldSection title="路由" action={<SingBoxDocs page="route" />}>
        <form.Field name="final">
          {(field) => (
            <FieldRow label="final" htmlFor="route-final" wide>
              <OutboundSelect
                id="route-final"
                choices={outboundChoices(profile, subscriptions, values.final, 'final')}
                value={field.state.value}
                invalid={invalid(field.state.meta)}
                onChange={field.handleChange}
              />
            </FieldRow>
          )}
        </form.Field>
        <form.Field name="findProcess">
          {(field) => <SwitchRow id="route-find-process" label="find_process" checked={field.state.value} onCheckedChange={field.handleChange} />}
        </form.Field>
        <form.Field name="findNeighbor">
          {(field) => <SwitchRow id="route-find-neighbor" label="find_neighbor" checked={field.state.value} onCheckedChange={field.handleChange} />}
        </form.Field>
        <form.Field name="leaseFiles">
          {(field) => (
            <ListField
              id="route-lease-files"
              label="dhcp_lease_files"
              itemLabel="文件"
              value={field.state.value}
              invalid={(row) => invalid(field.state.meta) && !validLeaseRow(row)}
              onChange={field.handleChange}
              onBlur={field.handleBlur}
            />
          )}
        </form.Field>
        <form.Field name="httpClient">
          {(field) => (
            <FieldRow label="default_http_client" htmlFor="route-http-client" wide>
              <Select
                items={clients}
                value={field.state.value in clients ? field.state.value : ''}
                onValueChange={(next) => field.handleChange(String(next ?? ''))}
              >
                <SelectTrigger id="route-http-client" className="w-full bg-background data-placeholder:text-foreground">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(clients).map(([value, text]) => (
                    <SelectItem key={value} value={value}>
                      {text}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldRow>
          )}
        </form.Field>
        <form.Field name="domainResolver">
          {(field) => (
            <FieldRow label="default_domain_resolver" htmlFor="route-domain-resolver" wide>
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
              {!values.resolverFields && <p role="alert" className="text-xs text-destructive">请检查 default_domain_resolver_fields 的格式</p>}
            </FieldRow>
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
