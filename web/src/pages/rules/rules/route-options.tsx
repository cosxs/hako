import { useId } from 'react'

import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { FieldsDialog } from '@/components/fields-dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { fragmentModes, namedChoices, spoofMethods, useClientRows } from '@/hooks/use-client-rows'
import { changeOption, type OptionErrors } from '@/lib/client-fields'
import { DEFAULT_NETWORK_STRATEGY, routeOptionDisabled, routeParameterErrors, type RouteActionValues } from '@/lib/route-actions'

const networkStrategies = namedChoices('default', 'hybrid', 'fallback')
const width = 'w-full @min-[23rem]:w-[calc(100%-14.25rem)]'

type RouteOptionsProps = {
  value: RouteActionValues
  onChange: (value: RouteActionValues) => void
  errors?: OptionErrors
}

function RouteOptionRows({ value, onChange, errors }: RouteOptionsProps) {
  const id = useId()
  const change = (next: Record<string, unknown>) => onChange({ ...next, action: value.action })
  const row = useClientRows({ value, onChange: change, errors }, width)
  // Display defaults without adding an override to an untouched rule.
  const option = (key: string, choices?: Record<string, string>, fallback = '') => (
    <OptionField
      id={`${id}-${key}`}
      label={key}
      width={width}
      value={String(value[key] ?? fallback)}
      choices={choices}
      clearLabel={key === 'tls_fragment' ? '清空 tls_fragment' : undefined}
      inputProps={{ disabled: routeOptionDisabled(value, key) }}
      invalid={!!errors?.[key]}
      error={errors?.[key]}
      onChange={(input) => change(changeOption(value, key, input))}
    />
  )
  return (
    <>
      {row('override_address')}
      {row('override_port', 'number')}
      {option('network_strategy', networkStrategies, DEFAULT_NETWORK_STRATEGY)}
      {row('fallback_delay')}
      {row('udp_disable_domain_unmapping', 'switch')}
      {row('udp_connect', 'switch')}
      {row('udp_timeout')}
      {option('tls_fragment', fragmentModes)}
      {value.tls_fragment === 'segment' && row('tls_fragment_fallback_delay')}
      {row('tls_spoof')}
      {option('tls_spoof_method', spoofMethods, 'wrong-sequence')}
    </>
  )
}

export function RouteOptions({ value, onChange, errors }: RouteOptionsProps) {
  if (value.action === 'route-options') {
    return <RouteOptionRows value={value} onChange={onChange} errors={errors} />
  }
  const invalid = Object.keys(errors ?? {}).some(key => key !== 'outbound')
  return (
    <Field orientation="horizontal" className="flex-wrap justify-between py-2.5">
      <FieldLabel htmlFor="rule-route-options" className="font-mono text-[13px]">route_options</FieldLabel>
      <div className="flex items-center gap-2">
        {invalid && <span role="alert" className="text-xs text-destructive">请检查路由选项</span>}
        <FieldsDialog id="rule-route-options" label="route_options" compact
          value={value} onChange={onChange} validate={routeParameterErrors}>
          {(fields) => (
            <FieldSection title="route_options" action={<SingBoxDocs page="route/rule_action" />}>
              <RouteOptionRows {...fields} />
            </FieldSection>
          )}
        </FieldsDialog>
      </div>
    </Field>
  )
}
