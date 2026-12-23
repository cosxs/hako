import { Http2Fields, MultiplexFields, QuicFields } from '@/components/client-fields'
import { DialFields } from '@/components/dial-fields'
import { TlsFields } from '@/components/tls'
import { multiplexErrors } from '@/lib/client-fields'
import { dialErrors } from '@/lib/dial'
import { dialChoices } from '@/lib/dns-choices'
import type { OutboundItem } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { BasicFields } from '@/pages/policy/nodes/basic-fields'
import { nodeTlsErrors } from '@/pages/policy/nodes/config'
import type { NodeFieldProps } from '@/pages/policy/nodes/controls'
import type { Tab } from '@/pages/policy/nodes/draft'
import { nodeTlsGroups, tlsRequired } from '@/pages/policy/nodes/fields'
import { ObfsFields, RealmFields } from '@/pages/policy/nodes/quic-fields'
import { SshFields } from '@/pages/policy/nodes/ssh-fields'
import { nodeTransportErrors, nodeTransportOptions, nodeTransportPatch } from '@/pages/policy/nodes/transport'
import { V2RayTransportFields } from '@/pages/policy/nodes/v2ray-fields'

export function NodeTabFields({ tab, profile, editing, ...props }: NodeFieldProps & {
  tab: Tab
  profile: Profile
  editing: OutboundItem | null
}) {
  const { values, invalid, onChange } = props
  if (tab === 'obfs') return <ObfsFields {...props} />
  if (tab === 'realm') return <RealmFields {...props} profile={profile} />
  if (tab === 'key' || tab === 'advanced') return <SshFields {...props} advanced={tab === 'advanced'} />
  if (tab === 'http2' || tab === 'quic') {
    const Transport = tab === 'http2' ? Http2Fields : QuicFields
    return (
      <div className="@container">
        <Transport rotation={values.type === 'http'} value={nodeTransportOptions(values)} onChange={(next) => onChange(nodeTransportPatch(values, next))}
          errors={Object.keys(invalid).length ? nodeTransportErrors(values) : undefined} />
      </div>
    )
  }
  if (tab === 'transport')
    return <V2RayTransportFields values={values} invalid={invalid} onChange={onChange} />

  if (tab === 'tls') {
    return (
      <div className="@container">
        <TlsFields
          value={values.tls}
          required={tlsRequired(values)}
          groups={nodeTlsGroups(values)}
          errors={invalid.tls ? nodeTlsErrors(values) : undefined}
          onChange={(tls) => onChange({ tls })}
        />
      </div>
    )
  }

  if (tab === 'multiplex') {
    const mux = values.multiplex
    return (
      <div className="@container">
        <MultiplexFields value={mux} errors={invalid.multiplex ? multiplexErrors(mux) : undefined}
          onChange={(next) => onChange({ multiplex: next })} />
      </div>
    )
  }
  if (tab === 'dial') {
    const dial = values.dial
    return (
      <DialFields {...dialChoices(profile, editing)} value={dial} errors={invalid.dial ? dialErrors(dial) : undefined}
        onChange={(next) => onChange({ dial: next })} />
    )
  }

  return <BasicFields {...props} />
}
