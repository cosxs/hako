import { Button } from '@/components/ui/button'
import { isObject, type ClientOptions } from '@/lib/client-fields'
import { nodeTlsOptions } from '@/lib/node-fields'
import { OptionField } from '@/pages/core/fields'
import type { NodeFieldProps } from '@/pages/policy/node-controls'
import { FieldSection } from '@/pages/rules/form'

const width = 'w-full @min-[21rem]:w-[calc(100%-9.5rem)]'

// NaiveProxy's Cronet client only accepts a subset of outbound TLS.
// Keep PEM text as entered, including line breaks and multiple certificates.
export function NaiveTlsFields({ values, onChange }: NodeFieldProps) {
  const tls = nodeTlsOptions(values)
  if (!tls) return (
    <FieldSection title="TLS">
      <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
        <p role="alert" className="text-destructive">原有 tls_fields 格式无效</p>
        <Button type="button" variant="outline" onClick={() => onChange({ tls_fields: '' })}>重置 TLS</Button>
      </div>
    </FieldSection>
  )
  const { ech: rawEch, ...base } = tls
  const ech = isObject(rawEch) ? rawEch : {}
  const update = (patch: ClientOptions) => onChange({ tls_fields: JSON.stringify({ ...tls, ...patch }) })
  function input(key: string, nested = false) {
    const label = nested ? 'ech.' + key : key
    const value = (nested ? ech : base)[key]
    return (
      <OptionField id={'node-tls-' + label} label={label}
        width={nested ? 'w-full @min-[24rem]:w-[calc(100%-12rem)]' : width}
        value={Array.isArray(value) ? value.join('\n') : String(value ?? '')}
        multiline={key === 'certificate' || key === 'config'} invalid={false}
        onChange={(next) => {
          const patch = { [key]: next || undefined }
          update(nested ? { ech: { ...ech, ...patch } } : patch)
        }} />
    )
  }
  return (
    <FieldSection title="TLS">
      {input('server_name')}
      {input('certificate')}
      {input('certificate_path')}
      <OptionField id="node-tls-ech" label="ech" width={width} value={ech.enabled === true} invalid={false}
        onChange={(enabled) => update({ ech: { ...ech, enabled } })} />
      {ech.enabled === true && (
        <>
          {input('config', true)}
          {input('config_path', true)}
          {input('query_server_name', true)}
        </>
      )}
    </FieldSection>
  )
}
