import { FieldSection } from '@/components/fields'
import { useClientRows, type ClientFieldsProps } from '@/hooks/use-client-rows'
import { isObject } from '@/lib/client-fields'

export function EchFields(props: ClientFieldsProps) {
  const row = useClientRows(props)
  const ech = props.value.ech
  return (
    <FieldSection title="ECH">
      {row('enabled', 'switch', 'ech')}
      {isObject(ech) && ech.enabled === true && (
        <>
          {row('config', 'lines', 'ech')}
          {row('config_path', 'text', 'ech')}
          {row('query_server_name', 'text', 'ech')}
        </>
      )}
    </FieldSection>
  )
}
