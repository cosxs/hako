import { UdpOverTcpFields } from '@/components/client-fields'
import { FieldSection, SingBoxDocs } from '@/components/fields'
import { udpOverTcpErrors } from '@/lib/client-fields'
import { cn } from '@/lib/utils'
import { NodeOption, type NodeFieldProps } from '@/pages/policy/nodes/controls'
import { NaiveTlsFields } from '@/pages/policy/nodes/naive-tls-fields'
import { QUIC_NODES, usesRealm } from '@/pages/policy/nodes/quic'
import { QuicNodeField, quicWidth } from '@/pages/policy/nodes/quic-fields'
import { httpErrors } from '@/pages/policy/nodes/transport'

const width = 'w-full @min-[13rem]:w-[calc(100%-6.25rem)] @min-[20rem]:w-[calc(100%-7rem)]'
const longWidth = 'w-full @min-[23rem]:w-[calc(100%-14rem)]'
const vmessEncoding = { '': '禁用', packetaddr: 'packetaddr', xudp: 'xudp' }
const vlessEncoding = { '': '默认（xudp）', disabled: '禁用', packetaddr: 'packetaddr', xudp: 'xudp' }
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
  naive_connection_receive_window: longWidth,
  naive_rotation: longWidth,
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
  naive_connection_receive_window: '请填写字节数或带单位的大小，如 15 MB',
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

export function BasicFields(props: NodeFieldProps) {
  const { values, invalid, onChange } = props
  const type = values.type
  const quic = QUIC_NODES.includes(type)
  const hysteria2 = type === 'hysteria2'
  const tuic = type === 'tuic'
  const anytls = type === 'anytls'
  const naive = type === 'naive'
  const ssh = type === 'ssh'
  const socks = type === 'socks'
  const http = type === 'http'
  const httpConflicts = http ? httpErrors(values) : {}
  const snell = type === 'snell'
  const shadowsocks = type === 'shadowsocks'
  const vmess = type === 'vmess'
  const vless = type === 'vless'
  const udp = values.udp_over_tcp
  const udpFields = (
    <UdpOverTcpFields value={udp} errors={invalid.udp_over_tcp ? udpOverTcpErrors(udp) : undefined}
      onChange={(next) => onChange({ udp_over_tcp: next })} />
  )
  const option = (key: string, choices?: Record<string, string>) => {
    const fieldWidth = key === 'network' && quic ? quicWidth
      : key === 'network' && (vmess || vless) ? connectionWidth : widths[key] ?? width
    return (
      <NodeOption {...props} name={key} width={fieldWidth} choices={choices} itemLabel="请求头"
        conflict={httpConflicts[key]} message={key === 'uuid' && tuic ? '请填写有效的 UUID' : messages[key]} />
    )
  }

  const password = option('password')
  return (
    <div className={cn('grid grid-cols-1 items-start gap-4 md:gap-6',
      http ? 'min-[560px]:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]'
        : quic || naive || anytls || ssh ? 'min-[560px]:grid-cols-2'
        : 'min-[560px]:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]')}>
      <div className={cn('flex min-w-0 flex-col', naive ? 'gap-4' : 'gap-5')}>
        <FieldSection title="基本信息" action={<SingBoxDocs page={`outbound/${type}`} />}>
          {option('type')}
          {option('tag')}
          {usesRealm(values) ? (
            <div className="flex items-center justify-between gap-3 py-3">
              <span className="font-mono text-[13px]">realm</span>
              <span className="truncate text-muted-foreground">{String(values.realm.realm_id ?? '') || '已启用'}</span>
            </div>
          ) : (
            <>
              {option('server')}
              {option('server_port')}
            </>
          )}
          {option('uuid')}
          {option('method')}
          {option('socks_version')}
          {option('username')}
          {snell ? (
            <>
              {option('snell_version')}
              {option('psk')}
              {option('userkey')}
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
              {(!['2', '3'].includes(String(values.version)) || !!values.path) && option('path')}
            </>
          )}
          {shadowsocks && (
            <>
              {option('plugin')}
              {option('plugin_opts')}
            </>
          )}
          {vmess && (
            <>
              {option('security')}
              {option('alter_id')}
              {option('global_padding')}
              {option('authenticated_length')}
            </>
          )}
          {option('flow')}
          {option('network')}
          {option('reuse')}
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
              {option('naive_connection_receive_window')}
              {option('naive_rotation')}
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
        {snell && values.version === '4' && (
          <FieldSection title="混淆">
            {option('obfs_mode')}
            {option('obfs_host')}
          </FieldSection>
        )}
        {snell && values.version === '6' && (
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
            </FieldSection>
          </>
        )}
      </div>
    </div>
  )
}
