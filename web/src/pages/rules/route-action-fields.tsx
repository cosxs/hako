import { CLIENT_FIELD_WIDTH as width, ResolverRows, RouteOptionRows } from '@/components/client-fields'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { ClientOptions } from '@/lib/client-fields'
import { activeDnsServers } from '@/lib/core'
import { label, type Profile, type Subscription } from '@/lib/policy'
import {
  changeRouteAction, PROTOCOLS, ROUTE_ACTIONS, routeActionErrors, usesRouteOptions,
  type RouteAction, type RouteActionValues,
} from '@/lib/route-actions'
import { outboundChoices } from '@/lib/rules'
import { OptionField, SingBoxDocs } from '@/pages/core/fields'
import { FieldSection, OutboundSelect } from '@/pages/rules/form'

const actions = Object.fromEntries(ROUTE_ACTIONS.map((name) => [name, name]))
const methods = { default: 'default', drop: 'drop', reply: 'reply' }
const sniffers = Object.fromEntries(PROTOCOLS.map((protocol) => [protocol, protocol]))
const labelClass = 'font-mono text-[13px]'

export function RouteActionFields({ profile, subscriptions, value, onChange, invalid }: {
  profile: Profile
  subscriptions: Subscription[]
  value: RouteActionValues
  onChange: (value: RouteActionValues) => void
  invalid: boolean
}) {
  const { action } = value
  const choices = outboundChoices(profile, subscriptions, value.outbound ?? '', action === 'bypass' ? 'bypass' : 'rule')
  const servers = Object.fromEntries([
    ['', '按 DNS 规则'],
    ...activeDnsServers(profile).filter((server) => server.type !== 'fakeip').map((server) => [server['.name'], label(server)]),
  ])
  const errors = invalid ? routeActionErrors(value) : {}
  const options = { value, errors, onChange: (next: ClientOptions) => onChange({ ...next, action }) }

  function selectAction(next: RouteAction) {
    const first = choices.flatMap((group) => group.items).find(([id]) => id)?.[0] ?? ''
    onChange(changeRouteAction(value, next, first))
  }

  return (
    <>
      <FieldSection title="动作" action={<SingBoxDocs page="route/rule_action" />}>
        <OptionField id="rule-action" label="action" width={width} value={action} choices={actions}
          invalid={!!errors.action} error={errors.action} onChange={(next) => selectAction(next as RouteAction)} />
        {(action === 'route' || action === 'bypass') && (
          <Field orientation="horizontal" className="@container flex-wrap justify-between gap-x-3 gap-y-1.5 py-2.5">
            <FieldLabel htmlFor="rule-outbound" className={labelClass}>outbound</FieldLabel>
            <div className={width}>
              <OutboundSelect id="rule-outbound" choices={choices} value={value.outbound ?? ''}
                invalid={!!errors.outbound} onChange={(outbound) => onChange({ ...value, outbound })} />
              {errors.outbound && <p role="alert" className="mt-1 text-xs text-destructive">{errors.outbound}</p>}
            </div>
          </Field>
        )}
        {action === 'reject' && (
          <>
            <OptionField id="rule-method" label="method" width={width} value={value.method || 'default'} choices={methods}
              invalid={!!errors.method} error={errors.method} onChange={(method) => onChange({ action, method: String(method), no_drop: method !== 'drop' && !!value.no_drop })} />
            {value.method !== 'drop' && (
              <OptionField id="rule-no-drop" label="no_drop" width={width} value={!!value.no_drop} invalid={false}
                onChange={(no_drop) => onChange({ ...value, no_drop })} />
            )}
          </>
        )}
        {action === 'sniff' && (
          <>
            <Field orientation="horizontal" className="@container flex-wrap justify-between gap-x-3 gap-y-1.5 py-2.5">
              <FieldLabel htmlFor="rule-sniffer" className={labelClass}>sniffer</FieldLabel>
              <div className={width}>
                <Select multiple items={sniffers} value={value.sniffer ?? []} onValueChange={(sniffer) => onChange({ ...value, sniffer })}>
                  <SelectTrigger id="rule-sniffer" className="w-full bg-background font-mono text-[13px]" aria-invalid={!!errors.sniffer}>
                    <SelectValue className="min-w-0 truncate">{(names: string[]) => names.join(', ') || '全部'}</SelectValue>
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    {PROTOCOLS.map((name) => <SelectItem key={name} value={name} className={labelClass}>{name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {errors.sniffer && <p role="alert" className="mt-1 text-xs text-destructive">{errors.sniffer}</p>}
              </div>
            </Field>
            <OptionField id="rule-timeout" label="timeout" width={width} value={String(value.timeout ?? '')}
              invalid={!!errors.timeout} error={errors.timeout} onChange={(timeout) => onChange({ ...value, timeout })} />
          </>
        )}
        {action === 'resolve' && (
          <>
            <OptionField id="rule-server" label="server" width={width} value={value.server ?? ''} choices={servers}
              invalid={false} onChange={(server) => onChange({ ...value, server: String(server) })} />
            <ResolverRows {...options} />
          </>
        )}
      </FieldSection>
      {usesRouteOptions(action) && (
        <FieldSection title="路由选项">
          <RouteOptionRows {...options} />
        </FieldSection>
      )}
    </>
  )
}
