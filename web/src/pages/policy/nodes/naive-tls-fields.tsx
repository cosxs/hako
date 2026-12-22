import { FieldSection, OptionField } from '@/components/fields'
import { TlsEnabled } from '@/components/tls/basic'
import { isObject, type ClientOptions } from '@/lib/client-fields'
import type { NodeFieldProps } from '@/pages/policy/nodes/controls'

const width = 'w-full @min-[21rem]:w-[calc(100%-9.5rem)]'

// NaiveProxy's Cronet client only accepts a subset of outbound TLS.
// Keep PEM text as entered, including line breaks and multiple certificates.
export function NaiveTlsFields({ values, onChange }: NodeFieldProps) {
  const tls = values.tls
  const { ech: rawEch, ...base } = tls
  const ech = isObject(rawEch) ? rawEch : {}
  const update = (patch: ClientOptions) => onChange({ tls: { ...tls, ...patch } })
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
      <TlsEnabled value={tls} required onChange={update} />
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
