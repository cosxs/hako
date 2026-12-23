import { z } from 'zod'

import { isObject } from '@/lib/client-fields'
import { list, text } from '@/lib/config'
import { dialErrors, dialValues } from '@/lib/dial'
import { interfaceNameError, prefixErrors, prefixList } from '@/lib/ip-prefix'
import type { EndpointItem } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { udpTimeoutError, udpTimeoutOption, udpTimeoutSeconds } from '@/lib/udp-timeout'
import { endpointTagError, validInteger, type TabErrors } from '@/pages/endpoints/config'
import type { Endpoint } from '@/sing-box/config'

export const tailscaleTabs = { general: '基本', routes: '路由', network: '网络', derp: 'DERP', services: '服务', dial: '拨号字段' }
export type TailscaleTab = keyof typeof tailscaleTabs

export function stateDirectory(profile: Profile, id: string) {
  return profile.tailscale_base + id
}

export function tailscaleValues(profile: Profile, id: string, section: EndpointItem | null) {
  const v = section?.value
  const ssh = isObject(v?.ssh_server) ? v.ssh_server : { enabled: v?.ssh_server }
  return {
    tag: v?.tag ?? '',
    hostname: v?.hostname ?? '',
    state_directory: v?.state_directory ?? (section ? '' : stateDirectory(profile, id)),
    control_url: v?.control_url ?? '',
    auth_key: v?.auth_key ?? '',
    ephemeral: !!v?.ephemeral,
    on_demand: !!v?.on_demand,
    accept_routes: !!v?.accept_routes,
    exit_node: v?.exit_node ?? '',
    exit_node_allow_lan_access: !!v?.exit_node_allow_lan_access,
    advertise_routes: list(v?.advertise_routes),
    advertise_exit_node: !!v?.advertise_exit_node,
    advertise_tags: list(v?.advertise_tags),
    derp_region: text(v?.derp_region),
    derp_servers: v?.derp_servers == null ? [] : Array.isArray(v.derp_servers) ? v.derp_servers : [v.derp_servers],
    disable_control_derp_servers: !!v?.disable_control_derp_servers,
    derp_dialer: { ...v?.derp_dialer },
    wireguard_dialer: { ...v?.wireguard_dialer },
    listen_port: text(v?.listen_port),
    relay_server_port: text(v?.relay_server_port),
    relay_server_static_endpoints: list(v?.relay_server_static_endpoints),
    system_interface: !!v?.system_interface,
    system_interface_name: v?.system_interface_name ?? '',
    system_interface_mtu: text(v?.system_interface_mtu),
    udp_timeout: udpTimeoutSeconds(v?.udp_timeout),
    ssh_server: !!ssh.enabled,
    disable_pty: !!ssh.disable_pty,
    disable_sftp: !!ssh.disable_sftp,
    disable_forwarding: !!ssh.disable_forwarding,
    taildrop_directory: v?.taildrop_directory ?? '',
    dial: dialValues(v),
  }
}

export type TailscaleValues = ReturnType<typeof tailscaleValues>

function validEndpoint(value: string) {
  const match = value.match(/^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/)
  return match && validInteger(match[3], 65535) && (match[1] ? z.ipv6().safeParse(match[1]) : z.ipv4().safeParse(match[2])).success
}

// Fast feedback for lexical aliases. The backend resolves existing
// parent directories and checks the final overlay, including subscriptions.
function directoryKey(input: string) {
  const path = input.trim()
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.length && parts.at(-1) !== '..') parts.pop()
    else if (!path.startsWith('/')) parts.push(part)
  }
  return (path.startsWith('/') ? '/' : '') + parts.join('/')
}

export function tailscaleErrors(profile: Profile, section: EndpointItem | null, v: TailscaleValues, subscribed?: ReadonlySet<string>) {
  const errors: TabErrors<TailscaleTab> = { general: {}, routes: {}, network: {}, derp: {}, services: {}, dial: dialErrors(v.dial) }
  const { general, routes, network, derp } = errors
  if (!validInteger(v.derp_region, 0x7fffffff)) derp.derp_region = '请填写非负整数'
  else if (Number(v.derp_region) && (v.derp_servers.length || v.disable_control_derp_servers))
    derp.derp_region = '与 derp_servers、disable_control_derp_servers 互斥'
  if (Object.keys(dialErrors(v.derp_dialer)).length) derp.derp_dialer = '请检查拨号字段'
  if (Object.keys(dialErrors(v.wireguard_dialer)).length) network.wireguard_dialer = '请检查拨号字段'
  if (!v.derp_servers.length && !Number(v.derp_region) && v.derp_dialer.detour)
    derp.derp_dialer = '设置 detour 时需要指定 derp_region 或 derp_servers'
  if (!v.derp_servers.length && v.disable_control_derp_servers && Object.keys(v.derp_dialer).length)
    derp.derp_dialer = '禁用控制服务器的 DERP 时需要指定 derp_servers'
  if (v.wireguard_dialer.detour && (Number(v.listen_port) || v.relay_server_port.trim()))
    network.wireguard_dialer = 'detour 与 listen_port、relay_server_port 互斥'
  const tag = endpointTagError(profile, section, v.tag, subscribed)
  if (tag) general.tag = tag
  const url = v.control_url.trim()
  if (url && (!/^https?:\/\/[^\s/?#]+\S*$/i.test(url) || !URL.canParse(url))) general.control_url = '请填写 HTTP 或 HTTPS 地址'
  const dir = directoryKey(v.state_directory)
  if (dir && profile.endpoints.some(other => other.id !== section?.id && other.value.type === 'tailscale' &&
      directoryKey(other.value.state_directory ?? '') === dir))
    general.state_directory = '该状态目录已被其他 Tailscale 端点使用'
  const prefix = Object.values(prefixErrors(v.advertise_routes, 'route_address'))[0]
  if (prefix) routes.advertise_routes = prefix
  if (prefixList(v.advertise_routes).some(route => route === '0.0.0.0/0' || route === '::/0'))
    routes.advertise_routes = '通告默认路由请使用 advertise_exit_node'
  if (v.exit_node.trim() && v.advertise_exit_node) routes.exit_node = '不能同时使用和通告出口节点'
  for (const key of ['listen_port', 'relay_server_port'] as const)
    if (!validInteger(v[key], 65535)) network[key] = '请填写 0 到 65535 之间的整数'
  const iface = interfaceNameError(v.system_interface_name)
  if (v.system_interface && iface) network.system_interface_name = iface
  if (v.system_interface && !validInteger(v.system_interface_mtu, 0xffffffff)) network.system_interface_mtu = '请填写 32 位无符号整数'
  const timeout = udpTimeoutError(v.udp_timeout)
  if (timeout) network.udp_timeout = timeout
  if (!prefixList(v.relay_server_static_endpoints).every(validEndpoint))
    network.relay_server_static_endpoints = '请填写 IP 和端口，例如 192.0.2.1:40000 或 [2001:db8::1]:40000'
  return errors
}

function rows(values: string[]) {
  const lines = values.map(line => line.trim()).filter(Boolean)
  return lines.length ? lines : undefined
}

export function tailscaleOptions(v: TailscaleValues, section: EndpointItem | null): Endpoint {
  const advanced = isObject(section?.value.ssh_server) || v.disable_pty || v.disable_sftp || v.disable_forwarding
  return {
    type: 'tailscale',
    tag: v.tag.trim(),
    hostname: v.hostname.trim() || undefined,
    state_directory: v.state_directory.trim() || undefined,
    control_url: v.control_url.trim() || undefined,
    auth_key: v.auth_key.trim() || undefined,
    ephemeral: v.ephemeral || undefined,
    on_demand: v.on_demand || undefined,
    accept_routes: v.accept_routes || undefined,
    exit_node: v.exit_node.trim() || undefined,
    exit_node_allow_lan_access: v.exit_node_allow_lan_access || undefined,
    advertise_routes: rows(v.advertise_routes),
    advertise_tags: rows(v.advertise_tags),
    derp_region: Number(v.derp_region) || undefined,
    derp_servers: v.derp_servers.length ? v.derp_servers : undefined,
    disable_control_derp_servers: v.disable_control_derp_servers || undefined,
    derp_dialer: Object.keys(v.derp_dialer).length ? v.derp_dialer : undefined,
    wireguard_dialer: Object.keys(v.wireguard_dialer).length ? v.wireguard_dialer : undefined,
    advertise_exit_node: v.advertise_exit_node || undefined,
    listen_port: Number(v.listen_port) || undefined,
    // relay_server_port is optional. Preserve an explicit zero.
    relay_server_port: v.relay_server_port.trim() ? Number(v.relay_server_port) : undefined,
    relay_server_static_endpoints: rows(v.relay_server_static_endpoints),
    system_interface: v.system_interface || undefined,
    system_interface_name: v.system_interface_name.trim() || undefined,
    system_interface_mtu: Number(v.system_interface_mtu) || undefined,
    udp_timeout: udpTimeoutOption(v.udp_timeout),
    ssh_server: advanced ? {
      enabled: v.ssh_server, disable_pty: v.disable_pty || undefined, disable_sftp: v.disable_sftp || undefined,
      disable_forwarding: v.disable_forwarding || undefined,
    } : v.ssh_server || undefined,
    taildrop_directory: v.taildrop_directory.trim() || undefined,
    ...v.dial,
  }
}
