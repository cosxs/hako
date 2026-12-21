import { useQuery } from '@tanstack/react-query'
import { useId, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { dialErrors, isObject, resolverErrors, resolverTag, tlsErrors, type ClientOptions, type OptionErrors } from '@/lib/client-fields'
import { STRATEGIES } from '@/lib/core'
import { devicesQuery } from '@/lib/hako'
import { OptionField, SingBoxDocs } from '@/pages/core/fields'
import { FieldRow, FieldSection } from '@/pages/rules/form'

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
export const CLIENT_FIELD_WIDTH = 'w-full @min-[20rem]:w-[calc(100%-13.5rem)] @min-[34rem]:w-3/5'
const COLUMNS = 'grid items-start gap-5 @min-[44rem]:grid-cols-2'
const fragmentModes = choices('segment', 'disorder', 'record')
const spoofMethods = choices('wrong-sequence', 'wrong-checksum', 'wrong-ack', 'wrong-md5', 'wrong-timestamp')
const networkStrategies = { '': '不指定', default: 'default', hybrid: 'hybrid', fallback: 'fallback' }

type Control = 'text' | 'switch' | 'lines' | 'number' | 'mbps' | Choices

// Read and update only the selected key. A resolver can be a tag or a
// { server, ... } object; changing its server must retain its other settings.
function useRows({ value, onChange, errors }: FieldsProps) {
  const id = useId()
  return function row(key: string, control: Control = 'text', parent?: string, itemLabel?: string) {
    const path = parent ? `${parent}.${key}` : key
    const group = parent ? value[parent] : value
    const fields = isObject(group) ? group : {}
    const raw = key === 'domain_resolver' ? resolverTag(value) : fields[key]
    const text = Array.isArray(raw) ? raw.join('\n') : String(raw ?? '')
    const current = control === 'switch' ? raw === true
      : itemLabel ? (Array.isArray(raw) ? raw.map(String) : text ? [text] : [])
      : text

    function change(input: string | boolean | string[]) {
      const next = { ...fields }
      if (input === '' || (Array.isArray(input) && !input.length)) {
        delete next[key]
      } else if (key === 'domain_resolver' && isObject(value.domain_resolver)) {
        next[key] = { ...value.domain_resolver, server: input }
      } else if ((control === 'number' || control === 'mbps') && typeof input === 'string' && /^\d+$/.test(input)) {
        next[key] = Number(input)
      } else {
        next[key] = input
      }
      if (!parent) return onChange(next)
      if (parent === 'domain_resolver' && typeof group === 'string') next.server = group
      const updated = { ...value }
      if (Object.keys(next).length) updated[parent] = next
      else delete updated[parent]
      onChange(updated)
    }

    return (
      <OptionField
        id={`${id}-${path}`}
        label={key}
        width={key === 'certificate_public_key_sha256' ? 'w-full @min-[34rem]:w-1/2' : CLIENT_FIELD_WIDTH}
        value={current}
        itemLabel={itemLabel}
        unit={control === 'mbps' ? 'Mbps' : undefined}
        inputType={control === 'mbps' ? 'number' : undefined}
        choices={typeof control === 'object' ? control : undefined}
        clearLabel={key === 'detour' ? '清空 detour' : undefined}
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

type DialChoices = {
  outbounds: Choices
  resolvers: Choices
}

function pair(left: ReactNode, right: ReactNode) {
  return (
    <div className="grid gap-x-8 divide-y *:min-w-0 *:py-2 @min-[44rem]:grid-cols-2 @min-[44rem]:divide-y-0">
      {left}
      {right}
    </div>
  )
}

const resolverStrategies = { '': '默认', ...STRATEGIES }

export function ResolverRows({ nested, ...props }: FieldsProps & { nested?: boolean }) {
  const row = useRows(props)
  const parent = nested ? 'domain_resolver' : undefined
  return (
    <>
      {pair(row('strategy', resolverStrategies, parent), row('timeout', 'text', parent))}
      {pair(row('disable_cache', 'switch', parent), row('disable_optimistic_cache', 'switch', parent))}
      {pair(row('rewrite_ttl', 'number', parent), row('client_subnet', 'text', parent))}
    </>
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

export function DomainResolverDialog(props: Omit<FieldsProps, 'errors'> & { id: string }) {
  return (
    <ClientFieldsDialog {...props} label="default_domain_resolver" validate={resolverErrors}>
      {(fields) => (
        <FieldSection title="default_domain_resolver" action={<SingBoxDocs page="shared/dial" />}>
          <ResolverRows {...fields} />
        </FieldSection>
      )}
    </ClientFieldsDialog>
  )
}

export function DialFields({ outbounds, resolvers, ...props }: FieldsProps & DialChoices) {
  const row = useRows(props)
  const { data: devices } = useQuery(devicesQuery)
  const interfaces = Object.fromEntries([['', '不指定'], ['lo', 'lo'], ...(devices ?? [])])
  return (
    <div className="@container flex min-w-0 flex-col gap-5">
      <FieldSection title="拨号字段" action={<SingBoxDocs page="shared/dial" />}>
        {pair(row('detour', outbounds), row('domain_resolver', resolvers))}
        {pair(row('connect_timeout'), row('bind_interface', interfaces))}
        {pair(row('inet4_bind_address'), row('inet6_bind_address'))}
        {pair(row('routing_mark', 'number'), row('netns'))}
        {pair(row('bind_address_no_port', 'switch'), row('reuse_addr', 'switch'))}
        {pair(row('tcp_fast_open', 'switch'), row('tcp_multi_path', 'switch'))}
        {pair(row('disable_tcp_keep_alive', 'switch'), row('udp_fragment', 'switch'))}
        {pair(row('tcp_keep_alive'), row('tcp_keep_alive_interval'))}
      </FieldSection>
      {props.value.domain_resolver != null && (
        <FieldSection title="domain_resolver"><ResolverRows nested {...props} /></FieldSection>
      )}
    </div>
  )
}

type RowProps = {
  id: string
  value: ClientOptions | null
  invalid: boolean
  onChange: FieldsProps['onChange']
}

export function TlsFieldsRow({ hideEnabled, ...props }: RowProps & { hideEnabled?: boolean }) {
  return (
    <ClientFieldsRow {...props} label="TLS" option="tls_fields" validate={tlsErrors}>
      {(fields) => <TlsFields {...fields} hideEnabled={hideEnabled} />}
    </ClientFieldsRow>
  )
}

export function DialFieldsRow({ outbounds, resolvers, ...props }: RowProps & DialChoices) {
  return (
    <ClientFieldsRow {...props} label="拨号字段" option="dial_fields" validate={dialErrors}>
      {(fields) => <DialFields {...fields} outbounds={outbounds} resolvers={resolvers} />}
    </ClientFieldsRow>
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

type EditorProps = {
  label: string
  validate: (options: ClientOptions) => OptionErrors
  children: (fields: FieldsProps) => ReactNode
}

function ClientFieldsRow({ id, value, invalid, option, label, ...props }: RowProps & EditorProps & { option: string }) {
  return (
    <FieldRow label={label} htmlFor={id} wide>
      {value ? (
        <div className="flex items-center justify-end gap-2">
          {invalid && <span role="alert" className="text-xs text-destructive">请检查{label}</span>}
          <ClientFieldsDialog id={id} label={label} value={value} {...props} />
        </div>
      ) : (
        <p role="alert" className="text-destructive">{label}格式错误，请检查配置文件中的 {option}。</p>
      )}
    </FieldRow>
  )
}

// A draft is committed to the parent form only on Done. The parent still
// owns Save, so cancelling the dialog never writes to the router.
function ClientFieldsDialog({ id, value, onChange, label, validate, children }: EditorProps & Omit<FieldsProps, 'errors'> & { id: string }) {
  const [draft, setDraft] = useState<ClientOptions | null>(null)
  const [tried, setTried] = useState(false)
  const errors = draft && tried ? validate(draft) : undefined

  return (
    <Dialog
      open={draft !== null}
      onOpenChange={(open) => {
        setDraft(open ? value : null)
        setTried(false)
      }}
    >
      <DialogTrigger id={id} render={<Button type="button" variant="outline" size="sm" className="bg-background" />}>
        配置…
      </DialogTrigger>
      <DialogContent showCloseButton={false} className="flex max-h-[calc(100dvh-2rem)] w-[min(960px,calc(100%-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[960px]">
        <DialogTitle className="sr-only">{label}</DialogTitle>
        <DialogDescription className="sr-only">点击完成后，回到页面保存设置。</DialogDescription>
        <form
          noValidate
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            event.stopPropagation()
            setTried(true)
            if (!draft || Object.keys(validate(draft)).length) return
            onChange(draft)
            setDraft(null)
          }}
        >
          <div className="@container min-h-0 overflow-y-auto px-6 py-5">
            {draft && children({ value: draft, onChange: setDraft, errors })}
          </div>
          <DialogFooter className="flex-row justify-end border-t px-6 py-3.5">
            <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit">完成</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
