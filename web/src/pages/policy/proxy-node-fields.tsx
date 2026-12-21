import { DialFields, Http2Fields, MultiplexFields, QuicFields, TlsFields, UdpOverTcpFields } from '@/components/client-fields'
import { Button } from '@/components/ui/button'
import { V2RayTransportFields } from '@/components/v2ray-transport-fields'
import { dialErrors, isObject, multiplexErrors, optionsText, parseOptions, udpOverTcpErrors } from '@/lib/client-fields'
import { dialChoices } from '@/lib/core'
import {
  multiplexPatch, multiplexValues, NETWORK_CHOICES, NODE_FIELDS, NODE_PROTOCOLS, nodeTlsErrors, nodeTlsOptions,
  SS_METHODS, SS_PLUGINS, tlsRequired, udpOverTcpValues, VMESS_SECURITY,
  type Tab,
} from '@/lib/node-fields'
import { httpErrors, nodeTransportErrors, nodeTransportOptions, nodeTransportPatch } from '@/lib/node-transport'
import type { Profile } from '@/lib/policy'
import { hopping, QUIC_NODES, usesRealm } from '@/lib/quic-nodes'
import type { ConfigSection } from '@/lib/config'
import { cn } from '@/lib/utils'
import { OptionField, SingBoxDocs } from '@/pages/core/fields'
import { NaiveTlsFields } from '@/pages/policy/naive-tls-fields'
import { NodeSecret, type NodeFieldProps } from '@/pages/policy/node-controls'
import { ObfsFields, QuicNodeField, quicWidth, RealmFields } from '@/pages/policy/quic-node-fields'
import { SshFields } from '@/pages/policy/ssh-fields'
import { FieldSection } from '@/pages/rules/form'

const width = 'w-full @min-[13rem]:w-[calc(100%-6.25rem)] @min-[20rem]:w-[calc(100%-7rem)]'
const fields = Object.fromEntries(NODE_FIELDS.map((field) => [field.key, field]))
const longWidth = 'w-full @min-[23rem]:w-[calc(100%-14rem)]'
const protocols = Object.fromEntries(Object.keys(NODE_PROTOCOLS).map((type) => [type, type]))
const methods = Object.fromEntries(SS_METHODS.map((method) => [method, method]))
const plugins = Object.fromEntries(SS_PLUGINS)
const networks = Object.fromEntries(NETWORK_CHOICES)
const security = Object.fromEntries(VMESS_SECURITY.map((method) => [method, method]))
const vmessEncoding = { '': '禁用', packetaddr: 'packetaddr', xudp: 'xudp' }
const vlessEncoding = { '': '默认（xudp）', disabled: '禁用', packetaddr: 'packetaddr', xudp: 'xudp' }
const flows = { '': '无', 'xtls-rprx-vision': 'xtls-rprx-vision' }
const connectionWidth = 'w-full @min-[20rem]:w-[calc(100%-8.5rem)]'
const widths: Record<string, string> = {
  uuid: 'w-full @min-[28rem]:w-[calc(100%-7rem)]',
  method: 'w-full @min-[21rem]:w-[calc(100%-7rem)]',
  security: connectionWidth,
  flow: connectionWidth,
  packet_encoding: connectionWidth,
  alter_id: connectionWidth,
  idle_session_check_interval: longWidth,
  idle_session_timeout: longWidth,
  min_idle_session: longWidth,
  client_metadata: longWidth,
  headers: 'w-full @min-[20rem]:w-[calc(100%-8rem)]',
  extra_headers: 'w-full @min-[20rem]:w-[calc(100%-8rem)]',
  insecure_concurrency: longWidth,
  naive_stream_receive_window: longWidth,
  quic_congestion_control: longWidth,
  quic_session_receive_window: longWidth,
}
const messages: Record<string, string> = {
  server: '请填写服务器地址',
  server_port: '请填写 1 到 65535 之间的端口',
  method: '请选择加密方式',
  security: '请选择当前内核支持的加密方式',
  uuid: '请填写用户 ID',
  alter_id: '请填写非负整数',
  flow: '请选择有效的流控模式',
  packet_encoding: '请选择有效的 UDP 包编码',
  idle_session_check_interval: '请填写非负秒数',
  idle_session_timeout: '请填写非负秒数',
  min_idle_session: '请填写非负整数',
  insecure_concurrency: '请填写非负整数',
  naive_stream_receive_window: '请填写字节数或带单位的大小，如 6 MB',
  quic_session_receive_window: '请填写字节数或带单位的大小，如 15 MB',
  quic_congestion_control: '请选择拥塞控制算法',
  extra_headers: '请使用 Name: value 格式',
  socks_version: '请选择版本 4、4a 或 5',
  http_version: '请选择自动、1、2 或 3',
  headers: '请使用 Name: value 格式',
  snell_version: '请选择版本 4 或 6',
  obfs_mode: '请选择有效的混淆模式',
  obfs_host: '请填写有效的主机名',
  mode: '请选择有效的流量整形模式',
}

export function ProxyNodeFields({ tab, profile, editing, ...props }: NodeFieldProps & {
  tab: Tab
  profile: Profile
  editing: ConfigSection | null
}) {
  const { values, invalid, onChange } = props
  const type = String(values.type)
  const quic = QUIC_NODES.includes(type)
  if (tab === 'obfs') return <ObfsFields {...props} />
  if (tab === 'realm') return <RealmFields {...props} profile={profile} />
  if (tab === 'key' || tab === 'advanced') return <SshFields {...props} advanced={tab === 'advanced'} />
  if (tab === 'http2' || tab === 'quic') {
    const Transport = tab === 'http2' ? Http2Fields : QuicFields
    return (
      <div className="@container">
        <Transport value={nodeTransportOptions(values)} onChange={(next) => onChange(nodeTransportPatch(values, next))}
          errors={Object.keys(invalid).length ? nodeTransportErrors(values) : undefined} />
      </div>
    )
  }
  if (tab === 'transport')
    return <V2RayTransportFields values={values} invalid={invalid} onChange={onChange} />

  if (tab === 'tls') {
    const tls = nodeTlsOptions(values)
    if (!tls) return (
      <div className="flex items-center gap-3">
        <p role="alert" className="text-destructive">原有 tls_fields 格式无效，请检查配置或重置 TLS。</p>
        <Button type="button" variant="outline" onClick={() => onChange({ tls_fields: '' })}>重置 TLS</Button>
      </div>
    )
    const tlsConflict = type === 'http' ? httpErrors(values, tls.enabled === true).tls_fields : undefined
    return (
      <div className="@container">
        {tlsConflict && <p role="alert" className="mb-3 text-sm text-destructive">{tlsConflict}</p>}
        <TlsFields value={tls} hideEnabled={tlsRequired(type)} errors={invalid.tls_fields ? nodeTlsErrors(tls) : undefined}
          onChange={(next) => {
            // Keep the previous Reality default when enabling it in the visual form.
            const realityWasOn = isObject(tls.reality) && tls.reality.enabled
            if (!quic && !realityWasOn && isObject(next.reality) && next.reality.enabled) {
              const utls = isObject(next.utls) ? next.utls : {}
              next.utls = { ...utls, enabled: true, fingerprint: utls.fingerprint || 'chrome' }
            }
            onChange({ tls_fields: JSON.stringify(next) })
          }} />
      </div>
    )
  }

  if (tab === 'multiplex') {
    const mux = multiplexValues(values)
    return (
      <div className="@container">
        <MultiplexFields value={mux} errors={invalid.multiplex_enabled ? multiplexErrors(mux) : undefined}
          onChange={(next) => onChange(multiplexPatch(next))} />
      </div>
    )
  }
  if (tab === 'dial') {
    const dial = parseOptions(String(values.dial_fields ?? ''))
    if (!dial) return <p role="alert" className="text-destructive">请检查配置文件中的 dial_fields 格式。</p>
    return (
      <DialFields {...dialChoices(profile, editing)} value={dial} errors={invalid.dial_fields ? dialErrors(dial) : undefined}
        onChange={(next) => onChange({ dial_fields: optionsText(next) })} />
    )
  }

  const hysteria2 = type === 'hysteria2'
  const tuic = type === 'tuic'
  const anytls = type === 'anytls'
  const naive = type === 'naive'
  const ssh = type === 'ssh'
  const socks = type === 'socks'
  const http = type === 'http'
  const httpConflicts = http ? httpErrors(values, nodeTlsOptions(values)?.enabled === true) : {}
  const snell = type === 'snell'
  const shadowsocks = type === 'shadowsocks'
  const vmess = type === 'vmess'
  const vless = type === 'vless'
  const udp = udpOverTcpValues(values)
  const udpFields = (
    <UdpOverTcpFields value={udp} errors={invalid.udp_over_tcp ? udpOverTcpErrors(udp) : undefined}
      onChange={(next) => onChange({ udp_over_tcp: next.enabled ? '1' : '', udp_over_tcp_version: String(next.version ?? 2) })} />
  )
  const option = (key: string, choices?: Record<string, string>) => {
    const field = fields[key]
    if (!field.show(values)) return null
    const numeric = field.duration || ['server_port', 'alter_id', 'min_idle_session', 'insecure_concurrency'].includes(key)
    const fieldWidth = key === 'network' && quic ? quicWidth
      : key === 'network' && (vmess || vless) ? connectionWidth : widths[key] ?? width
    return (
      <OptionField id={`node-${key}`} label={field.option} width={fieldWidth}
        choices={choices ?? (field.choices && Object.fromEntries(field.choices))}
        value={field.kind === 'switch' ? values[key] === '1' : values[key]}
        inputType={numeric ? 'number' : undefined} unit={field.unit} itemLabel="请求头"
        invalid={key in invalid || !!httpConflicts[key] || ((key === 'security' || key === 'snell_version') && !values[key])}
        error={key === 'tag' ? invalid.tag : key === 'uuid' && tuic ? '请填写有效的 UUID' : httpConflicts[key] ?? messages[key]}
        onChange={(next) => onChange({ [key]: typeof next === 'boolean' ? (next ? '1' : '') : next })} />
    )
  }

  const password = fields.password.show(values) && <NodeSecret {...props} name="password" title="password" width={width} />
  return (
    <div className={cn('grid grid-cols-1 items-start gap-4 md:gap-6',
      http ? 'min-[560px]:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]'
        : quic || naive || anytls || ssh ? 'min-[560px]:grid-cols-2'
        : 'min-[560px]:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]')}>
      <div className={cn('flex min-w-0 flex-col', naive ? 'gap-4' : 'gap-5')}>
        <FieldSection title="基本信息" action={<SingBoxDocs page={`outbound/${type}`} />}>
          {option('type', protocols)}
          {option('tag')}
          {usesRealm(values) ? (
            <div className="flex items-center justify-between gap-3 py-3">
              <span className="font-mono text-[13px]">realm</span>
              <span className="truncate text-muted-foreground">{values.realm_realm_id || '已启用'}</span>
            </div>
          ) : (
            <>
              {option('server')}
              {!hopping(values) && option('server_port')}
            </>
          )}
          {(vmess || vless || tuic) && option('uuid')}
          {shadowsocks && option('method', methods)}
          {socks && option('socks_version')}
          {(naive || http || socks) && option('username')}
          {snell ? (
            <>
              {option('snell_version')}
              <NodeSecret {...props} name="psk" title="psk" width={width} />
              <NodeSecret {...props} name="userkey" title="userkey" width={width} />
            </>
          ) : !ssh && password}
          {hysteria2 && (
            <>
              <QuicNodeField {...props} name="port_hopping" />
              <QuicNodeField {...props} name="server_ports" width="w-full @min-[18rem]:w-[calc(100%-7rem)]" />
              <QuicNodeField {...props} name="hop_interval" width="w-full @min-[14rem]:w-[calc(100%-8.75rem)]" />
              <QuicNodeField {...props} name="hop_interval_max" width="w-full @min-[14rem]:w-[calc(100%-8.75rem)]" />
            </>
          )}
        </FieldSection>
        {naive && (
          <>
            <FieldSection title="请求头">{option('extra_headers')}</FieldSection>
            {udpFields}
          </>
        )}
      </div>
      <div className={cn('flex min-w-0 flex-col', naive ? 'gap-4' : 'gap-5')}>
        <FieldSection title={ssh ? '认证信息' : '连接选项'}>
          {ssh && (
            <>
              {option('user')}
              {password}
            </>
          )}
          {http && (
            <>
              {option('http_version')}
              {option('disable_version_fallback')}
              {(!['2', '3'].includes(String(values.http_version)) || !!values.path) && option('path')}
              {httpConflicts.tls_fields && (
                <p className="py-2 text-xs text-muted-foreground">{httpConflicts.tls_fields}</p>
              )}
            </>
          )}
          {shadowsocks && (
            <>
              {option('plugin', plugins)}
              {!!values.plugin && option('plugin_opts')}
            </>
          )}
          {vmess && (
            <>
              {option('security', security)}
              {option('alter_id')}
              {option('global_padding')}
              {option('authenticated_length')}
            </>
          )}
          {vless && option('flow', flows)}
          {option('network', networks)}
          {snell && option('reuse')}
          {anytls && (
            <>
              {option('idle_session_check_interval')}
              {option('idle_session_timeout')}
              {option('min_idle_session')}
              {option('client_metadata')}
            </>
          )}
          {naive && (
            <>
              {option('insecure_concurrency')}
              {option('naive_stream_receive_window')}
            </>
          )}
          {vmess && option('packet_encoding', vmessEncoding)}
          {vless && option('packet_encoding', vlessEncoding)}
          {hysteria2 && (
            <>
              <QuicNodeField {...props} name="up_mbps" />
              <QuicNodeField {...props} name="down_mbps" />
              <QuicNodeField {...props} name="bbr_profile" />
              <QuicNodeField {...props} name="brutal_debug" />
              <QuicNodeField {...props} name="disable_chrome_parrot" />
            </>
          )}
          {tuic && (
            <>
              <QuicNodeField {...props} name="congestion_control" />
              <QuicNodeField {...props} name="udp_relay_mode" />
              <QuicNodeField {...props} name="udp_over_stream" />
              <QuicNodeField {...props} name="zero_rtt_handshake" />
              <QuicNodeField {...props} name="heartbeat" />
            </>
          )}
        </FieldSection>
        {snell && values.snell_version === '4' && (
          <FieldSection title="混淆">
            {option('obfs_mode')}
            {option('obfs_host')}
          </FieldSection>
        )}
        {snell && values.snell_version === '6' && (
          <FieldSection title="流量整形">{option('mode')}</FieldSection>
        )}
        {(shadowsocks || socks) && udpFields}
        {http && <FieldSection title="请求头">{option('headers')}</FieldSection>}
        {naive && (
          <>
            <NaiveTlsFields {...props} />
            <FieldSection title="QUIC">
              {option('quic')}
              {option('quic_congestion_control')}
              {option('quic_session_receive_window')}
            </FieldSection>
          </>
        )}
      </div>
    </div>
  )
}
