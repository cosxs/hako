import { useId } from 'react'

import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { fragmentModes, spoofMethods, useClientRows, type ClientFieldsProps } from '@/hooks/use-client-rows'
import { isObject } from '@/lib/client-fields'

const COLUMNS = 'grid items-start gap-5 @min-[44rem]:grid-cols-2'
const networkStrategies = { '': '不指定', default: 'default', hybrid: 'hybrid', fallback: 'fallback' }

export function Http2Fields(props: ClientFieldsProps) {
  const row = useClientRows(props)
  return (
    <FieldSection title="HTTP/2" action={<SingBoxDocs page="shared/http2" />}>
      {row('idle_timeout')}
      {row('keep_alive_period')}
      {row('stream_receive_window')}
      {row('connection_receive_window')}
      {row('max_concurrent_streams')}
    </FieldSection>
  )
}

export function QuicSection(props: ClientFieldsProps) {
  const row = useClientRows(props)
  return (
    <FieldSection title="QUIC" action={<SingBoxDocs page="shared/quic" />}>
      {row('initial_packet_size')}
      {row('disable_path_mtu_discovery', 'switch')}
    </FieldSection>
  )
}

export function QuicFields(props: ClientFieldsProps) {
  return (
    <div className={COLUMNS}>
      <QuicSection {...props} />
      <Http2Fields {...props} />
    </div>
  )
}

export function RouteOptionRows(props: ClientFieldsProps) {
  const row = useClientRows(props)
  return (
    <>
      {row('override_address')}
      {row('override_port', 'number')}
      {row('network_strategy', networkStrategies)}
      {row('fallback_delay')}
      {row('udp_disable_domain_unmapping', 'switch')}
      {row('udp_connect', 'switch')}
      {row('udp_timeout')}
      {row('tls_fragment', fragmentModes)}
      {props.value.tls_fragment === 'segment' && row('tls_fragment_fallback_delay')}
      {row('tls_spoof')}
      {!!props.value.tls_spoof && row('tls_spoof_method', spoofMethods)}
    </>
  )
}

export function UdpOverTcpFields({ value, onChange, errors }: ClientFieldsProps) {
  const id = useId()
  const width = 'w-full @min-[12rem]:w-[calc(100%-5rem)] @min-[20rem]:w-[calc(100%-7rem)]'
  return (
    <FieldSection title="UDP over TCP" action={<SingBoxDocs page="shared/udp-over-tcp" />}>
      <OptionField id={id} label="udp_over_tcp" width={width} value={!!value.enabled} invalid={false}
        onChange={(enabled) => onChange({ ...value, enabled })} />
      {!!value.enabled && (
        <OptionField id={id + '-version'} label="version" width={width} choices={{ '1': '1', '2': '2' }}
          value={String(value.version ?? 2)} invalid={!!errors?.version} error={errors?.version}
          onChange={(version) => onChange({ ...value, version })} />
      )}
    </FieldSection>
  )
}

export function MultiplexFields(props: ClientFieldsProps) {
  const row = useClientRows(props)
  const { enabled, max_connections, min_streams, max_streams, brutal } = props.value
  const hasMinimum = !!(max_connections || min_streams)
  return (
    <div className={COLUMNS}>
      <FieldSection title="多路复用" action={<SingBoxDocs page="shared/multiplex" />}>
        {row('enabled', 'switch')}
        {!!enabled && (
          <>
            {row('protocol', { h2mux: 'h2mux', smux: 'smux', yamux: 'yamux' })}
            {(!max_streams || hasMinimum) && row('max_connections', 'number')}
            {(!max_streams || hasMinimum) && row('min_streams', 'number')}
            {(!hasMinimum || !!max_streams) && row('max_streams', 'number')}
            {row('padding', 'switch')}
          </>
        )}
      </FieldSection>
      {!!enabled && (
        <FieldSection title="TCP Brutal" action={<SingBoxDocs page="shared/tcp-brutal" />}>
          {row('enabled', 'switch', 'brutal')}
          {isObject(brutal) && !!brutal.enabled && (
            <>
              {row('up_mbps', 'mbps', 'brutal')}
              {row('down_mbps', 'mbps', 'brutal')}
            </>
          )}
        </FieldSection>
      )}
    </div>
  )
}
