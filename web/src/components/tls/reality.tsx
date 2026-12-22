import { FieldSection } from '@/components/fields'
import { useClientRows, type ClientFieldsProps } from '@/hooks/use-client-rows'
import { isObject } from '@/lib/client-fields'

export function RealityFields(props: ClientFieldsProps) {
  const row = useClientRows(props)
  const reality = props.value.reality
  return (
    <FieldSection title="Reality">
      {row('enabled', 'switch', 'reality')}
      {isObject(reality) && reality.enabled === true && (
        <>
          {row('public_key', 'text', 'reality')}
          {row('short_id', 'text', 'reality')}
        </>
      )}
    </FieldSection>
  )
}
