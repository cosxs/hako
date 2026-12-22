import { useId } from 'react'

import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { FieldsDialogRow } from '@/components/fields-dialog'
import { changeOption, isObject, tlsErrors, type ClientOptions, type OptionErrors } from '@/lib/client-fields'

type Choices = Record<string, string>
type FieldsProps = {
  value: ClientOptions
  onChange: (value: ClientOptions) => void
  errors?: OptionErrors
}

function choices(...items: string[]) {
  return Object.fromEntries([['', '默认'], ...items.map((item) => [item, item])])
}

const TLS_VERSIONS = choices('1.0', '1.1', '1.2', '1.3')
const FINGERPRINTS = choices('chrome', 'firefox', 'edge', 'safari', '360', 'qq', 'ios', 'android', 'random', 'randomized',
  'chrome_psk', 'chrome_psk_shuffle', 'chrome_padding_psk_shuffle', 'chrome_pq', 'chrome_pq_psk')
const COLUMNS = 'grid items-start gap-5 @min-[44rem]:grid-cols-2'
const fragmentModes = choices('segment', 'disorder', 'record')
const spoofMethods = choices('wrong-sequence', 'wrong-checksum', 'wrong-ack', 'wrong-md5', 'wrong-timestamp')
const networkStrategies = { '': '不指定', default: 'default', hybrid: 'hybrid', fallback: 'fallback' }

type Control = 'text' | 'switch' | 'lines' | 'number' | 'mbps' | Choices

function useRows({ value, onChange, errors }: FieldsProps) {
  const id = useId()
  return function row(key: string, control: Control = 'text', parent?: string, itemLabel?: string) {
    const path = parent ? `${parent}.${key}` : key
    const group = parent ? value[parent] : value
    const fields = isObject(group) ? group : {}
    const raw = fields[key]
    const text = Array.isArray(raw) ? raw.join('\n') : String(raw ?? '')
    const current = control === 'switch' ? raw === true
      : itemLabel ? (Array.isArray(raw) ? raw.map(String) : text ? [text] : [])
      : text

    function change(input: string | boolean | string[]) {
      const next = changeOption(fields, key, input, control === 'number' || control === 'mbps')
      if (!parent) return onChange(next)
      onChange(changeOption(value, parent, Object.keys(next).length ? next : ''))
    }

    return (
      <OptionField
        id={`${id}-${path}`}
        label={key}
        width={key === 'certificate_public_key_sha256' ? 'w-full @min-[34rem]:w-1/2' : undefined}
        value={current}
        itemLabel={itemLabel}
        unit={control === 'mbps' ? 'Mbps' : undefined}
        inputType={control === 'mbps' ? 'number' : undefined}
        choices={typeof control === 'object' ? control : undefined}
        multiline={control === 'lines'}
        invalid={!!errors?.[path]}
        error={errors?.[path]}
        onChange={change}
      />
    )
  }
}

export function Http2Fields(props: FieldsProps) {
  const row = useRows(props)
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

export function QuicFields(props: FieldsProps) {
  const row = useRows(props)
  return (
    <div className={COLUMNS}>
      <FieldSection title="QUIC" action={<SingBoxDocs page="shared/quic" />}>
        {row('initial_packet_size')}
        {row('disable_path_mtu_discovery', 'switch')}
      </FieldSection>
      <Http2Fields {...props} />
    </div>
  )
}

// Outbound TLS, shared by clients. The nested option names match the JSON.
export function TlsFields({ hideEnabled = false, ...props }: FieldsProps & { hideEnabled?: boolean }) {
  const row = useRows(props)
  return (
    <div className={COLUMNS}>
      <div className="flex min-w-0 flex-col gap-5">
        <FieldSection title="TLS" action={<SingBoxDocs page="shared/tls" />}>
          {!hideEnabled && row('enabled', 'switch')}
          {row('engine', choices('go', 'apple', 'windows'))}
          {row('server_name')}
          {row('disable_sni', 'switch')}
          {row('insecure', 'switch')}
          {row('alpn', 'text', undefined, '协议')}
          {row('min_version', TLS_VERSIONS)}
          {row('max_version', TLS_VERSIONS)}
          {row('handshake_timeout')}
        </FieldSection>
        <FieldSection title="连接">
          {row('cipher_suites', 'text', undefined, '密码套件')}
          {row('curve_preferences', 'text', undefined, '曲线')}
          {row('kernel_tx', 'switch')}
          {row('kernel_rx', 'switch')}
          {row('fragment', fragmentModes)}
          {row('fragment_fallback_delay')}
          {row('spoof')}
          {row('spoof_method', spoofMethods)}
        </FieldSection>
        <FieldSection title="ECH">
          {row('enabled', 'switch', 'ech')}
          {row('config', 'lines', 'ech')}
          {row('config_path', 'text', 'ech')}
          {row('query_server_name', 'text', 'ech')}
        </FieldSection>
      </div>
      <div className="flex min-w-0 flex-col gap-5">
        <FieldSection title="服务器证书">
          {row('certificate_path')}
          {row('certificate', 'lines')}
          {row('certificate_sha256', 'text', undefined, '证书指纹')}
          {row('certificate_public_key_sha256', 'text', undefined, '公钥指纹')}
        </FieldSection>
        <FieldSection title="客户端证书">
          {row('client_certificate_path')}
          {row('client_certificate', 'lines')}
          {row('client_key_path')}
          {row('client_key', 'lines')}
        </FieldSection>
        <FieldSection title="uTLS">
          {row('enabled', 'switch', 'utls')}
          {row('fingerprint', FINGERPRINTS, 'utls')}
        </FieldSection>
        <FieldSection title="Reality">
          {row('enabled', 'switch', 'reality')}
          {row('public_key', 'text', 'reality')}
          {row('short_id', 'text', 'reality')}
        </FieldSection>
      </div>
    </div>
  )
}

export function RouteOptionRows(props: FieldsProps) {
  const row = useRows(props)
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

type RowProps = {
  id: string
  value: ClientOptions
  invalid: boolean
  onChange: FieldsProps['onChange']
}

export function TlsFieldsRow({ hideEnabled, ...props }: RowProps & { hideEnabled?: boolean }) {
  return (
    <FieldsDialogRow {...props} label="TLS" validate={tlsErrors}>
      {(fields) => <TlsFields {...fields} hideEnabled={hideEnabled} />}
    </FieldsDialogRow>
  )
}

export function UdpOverTcpFields({ value, onChange, errors }: FieldsProps) {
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

export function MultiplexFields(props: FieldsProps) {
  const row = useRows(props)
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
