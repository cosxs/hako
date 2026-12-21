import { FieldsDialogRow } from '@/components/fields-dialog'
import { UDP_NAT_BEHAVIORS, udpNatErrors, udpNatValues, type UdpNatValues } from '@/lib/udp-nat'
import { OptionField, SingBoxDocs } from '@/pages/core/fields'
import { FieldSection } from '@/pages/rules/form'

type UdpNatFieldsProps = {
  id: string
  value: UdpNatValues
  onChange: (value: UdpNatValues) => void
  invalid?: boolean
}

export function UdpNatFieldsRow({ id, value, onChange, invalid = false }: UdpNatFieldsProps) {
  return (
    <FieldsDialogRow
      id={id}
      label="UDP NAT 字段"
      value={value}
      invalid={invalid}
      validate={udpNatErrors}
      onChange={(draft) => onChange(udpNatValues(draft))}
      compact
    >
      {(fields) => <UdpNatFields id={id} {...fields} />}
    </FieldsDialogRow>
  )
}

export function UdpNatFields({ id, value: draft, onChange: update, errors }: Omit<UdpNatFieldsProps, 'invalid'> & {
  errors?: Record<string, string>
}) {
  const row = (key: keyof UdpNatValues) => {
    const choice = key === 'udp_mapping' || key === 'udp_filtering'
    return (
      <OptionField
        id={`${id}-${key}`}
        label={key}
        width="w-full @min-[25rem]:w-[calc(100%-10rem)]"
        value={draft[key]}
        choices={choice ? UDP_NAT_BEHAVIORS : undefined}
        inputType={choice ? undefined : 'number'}
        unit={key === 'udp_timeout' ? '秒' : undefined}
        invalid={!!errors?.[key]}
        error={errors?.[key]}
        onChange={(next) => update({ ...draft, [key]: String(next) })}
      />
    )
  }
  return (
    <FieldSection title="UDP NAT 字段" action={<SingBoxDocs page="shared/udp-nat" />}>
      {row('udp_timeout')}
      {row('udp_mapping')}
      {row('udp_filtering')}
      {row('udp_nat_max')}
    </FieldSection>
  )
}
