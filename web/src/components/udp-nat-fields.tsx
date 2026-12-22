import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { UDP_NAT_BEHAVIORS, type UdpNatValues } from '@/lib/udp-nat'

type UdpNatFieldsProps = {
  id: string
  value: UdpNatValues
  onChange: (value: UdpNatValues) => void
  errors?: Record<string, string>
}

export function UdpNatFields({ id, value: draft, onChange: update, errors }: UdpNatFieldsProps) {
  const row = (key: keyof UdpNatValues) => {
    const choice = key === 'udp_mapping' || key === 'udp_filtering'
    return (
      <OptionField
        id={`${id}-${key}`}
        label={key}
        width="w-full @min-[25rem]:w-[calc(100%-10rem)]"
        value={draft[key] ?? ''}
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
      {draft.udp_timeout != null && row('udp_timeout')}
      {row('udp_mapping')}
      {row('udp_filtering')}
      {row('udp_nat_max')}
    </FieldSection>
  )
}
