import { ResolverRows } from '@/components/dial-fields'
import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { Field, FieldLabel, FieldError } from '@/components/ui/field'
import { MultiSelect } from '@/components/multi-select'
import type { ClientOptions } from '@/lib/client-fields'
import { activeDnsServers } from '@/lib/dns-choices'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import {
  changeRouteAction, PROTOCOLS, ROUTE_ACTIONS, routeActionErrors, usesRouteOptions,
  type RouteAction, type RouteActionValues,
} from '@/lib/route-actions'
import { initialRuleOutbound } from '@/pages/rules/choices'
import { OutboundSelect } from '@/pages/rules/outbound-select'
import { RouteOptions } from '@/pages/rules/rules/route-options'

const actions = Object.fromEntries(ROUTE_ACTIONS.map((name) => [name, name]))
const methods = { default: 'default', drop: 'drop', reply: 'reply' }
const sniffers = Object.fromEntries(PROTOCOLS.map((protocol) => [protocol, protocol]))

export function RouteActionFields({ profile, value, onChange, invalid }: {
  profile: Profile
  value: RouteActionValues
  onChange: (value: RouteActionValues) => void
  invalid: boolean
}) {
  const { action } = value
  const servers = Object.fromEntries([
    ['', '按 DNS 规则'],
    ...activeDnsServers(profile).filter((server) => server.value.type !== 'fakeip').map((server) => [label(server), label(server)]),
  ])
  const errors = invalid ? routeActionErrors(value) : {}
  const options = { value, errors, onChange: (next: ClientOptions) => onChange({ ...next, action }) }

  function selectAction(next: RouteAction) {
    onChange(changeRouteAction(value, next, initialRuleOutbound(profile)))
  }

  return (
    <FieldSection title="动作" action={<SingBoxDocs page="route/rule_action" />}>
      <OptionField id="rule-action" label="action" value={action} choices={actions}
        invalid={!!errors.action} error={errors.action} onChange={(next) => selectAction(next as RouteAction)} />
      {(action === 'route' || action === 'bypass') && (
        <Field data-invalid={!!errors.outbound}>
          <FieldLabel htmlFor="rule-outbound">outbound</FieldLabel>
          <OutboundSelect id="rule-outbound" profile={profile} target={action} value={value.outbound ?? ''}
            invalid={!!errors.outbound} onChange={(outbound) => onChange({ ...value, outbound })} />
          {errors.outbound && <FieldError>{errors.outbound}</FieldError>}
        </Field>
      )}
      {usesRouteOptions(action) && <RouteOptions value={value} onChange={onChange} errors={errors} />}
      {action === 'reject' && (
        <>
          <OptionField id="rule-method" label="method" value={value.method || 'default'} choices={methods}
            invalid={!!errors.method} error={errors.method} onChange={(method) => onChange({ action, method: String(method), no_drop: method !== 'drop' && !!value.no_drop })} />
          {value.method !== 'drop' && (
            <OptionField id="rule-no-drop" label="no_drop" value={!!value.no_drop} invalid={false}
              onChange={(no_drop) => onChange({ ...value, no_drop })} />
          )}
        </>
      )}
      {action === 'sniff' && (
        <>
          <Field data-invalid={!!errors.sniffer}>
            <FieldLabel htmlFor="rule-sniffer">sniffer</FieldLabel>
            <MultiSelect id="rule-sniffer" items={sniffers} value={value.sniffer ?? []} invalid={!!errors.sniffer}
              emptyLabel="全部" onChange={(sniffer) => onChange({ ...value, sniffer })} />
            {errors.sniffer && <FieldError>{errors.sniffer}</FieldError>}
          </Field>
          <OptionField id="rule-timeout" label="timeout" value={String(value.timeout ?? '')}
            invalid={!!errors.timeout} error={errors.timeout} onChange={(timeout) => onChange({ ...value, timeout })} />
        </>
      )}
      {action === 'resolve' && (
        <>
          <OptionField id="rule-server" label="server" value={value.server ?? ''} choices={servers}
            invalid={false} onChange={(server) => onChange({ ...value, server: String(server) })} />
          <OptionField id="rule-route-only" label="route_only" value={!!value.route_only} invalid={false}
            onChange={checked => onChange({ ...value, route_only: checked === true })} />
          <ResolverRows {...options} />
        </>
      )}
    </FieldSection>
  )
}
