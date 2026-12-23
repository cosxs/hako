import { useId } from 'react'

import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { useClientRows, type ClientFieldsProps } from '@/hooks/use-client-rows'
import { isObject } from '@/lib/client-fields'

const COLUMNS = 'grid items-start gap-5 @min-[44rem]:grid-cols-2'

export function Http2Fields(props: ClientFieldsProps & { rotation?: boolean }) {
  const row = useClientRows(props)
  return (
    <FieldSection title="HTTP/2" action={<SingBoxDocs page="shared/http2" />}>
      {props.rotation !== false && row('connection_rotation_interval')}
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

export function QuicFields(props: ClientFieldsProps & { rotation?: boolean }) {
  return (
    <div className={COLUMNS}>
      <QuicSection {...props} />
      <Http2Fields {...props} />
    </div>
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
