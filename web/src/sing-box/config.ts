import type { DialOptions, Headers, Listable, OutboundReference, Resolver } from '@/sing-box/shared/dial'
import type { ListenOptions } from '@/sing-box/shared/listen'
import type { UdpNatOptions } from '@/sing-box/shared/udp-nat'

// Native objects can have additional properties from newer cores. An editor
// only owns the fields it renders. Child collections have independent item IDs.
export type NativeObject = Record<string, unknown>
export type Rule = NativeObject & {
  type?: string
  mode?: string
  rules?: Rule[]
  invert?: boolean
  action?: string
  route_only?: boolean
  outbound?: OutboundReference
  server?: string
  rule_set?: Listable<string>
}

export type Outbound = NativeObject & DialOptions & {
  type: string
  tag?: string
  server?: string
  server_port?: number
  tls?: NativeObject
  transport?: NativeObject
  realm?: NativeObject
  multiplex?: NativeObject
  udp_over_tcp?: boolean | NativeObject
  outbounds?: OutboundReference[]
  default?: OutboundReference
  interval?: string
  idle_timeout?: string
  interrupt_exist_connections?: boolean
  connection_rotation_interval?: string
  stream_receive_window?: string | number
  connection_receive_window?: string | number
  headers?: Headers
}

export type WireGuardPeer = NativeObject & {
  address?: string
  port?: number
  tag?: string
  public_key: string
  pre_shared_key?: string
  allowed_ips?: Listable<string>
  persistent_keepalive_interval?: number
  reserved?: string | number[]
}

export type DerpServer = string | (NativeObject & {
  server: string
  server_port?: number
  stun_port?: number
  tls?: NativeObject
})

export type Endpoint = NativeObject & DialOptions & UdpNatOptions & {
  type: string
  tag?: string
  system?: boolean
  name?: string
  mtu?: number
  address?: Listable<string>
  private_key?: string
  listen_port?: number
  workers?: number
  on_demand?: boolean
  peers?: WireGuardPeer[]
  hostname?: string
  state_directory?: string
  auth_key?: string
  control_url?: string
  ephemeral?: boolean
  accept_routes?: boolean
  exit_node?: string
  exit_node_allow_lan_access?: boolean
  advertise_routes?: Listable<string>
  derp_region?: number
  derp_servers?: Listable<DerpServer>
  disable_control_derp_servers?: boolean
  derp_dialer?: DialOptions
  wireguard_dialer?: DialOptions
  advertise_exit_node?: boolean
  advertise_tags?: Listable<string>
  relay_server_port?: number
  relay_server_static_endpoints?: string[]
  system_interface?: boolean
  system_interface_name?: string
  system_interface_mtu?: number
  ssh_server?: boolean | (NativeObject & {
    enabled?: boolean; disable_pty?: boolean; disable_sftp?: boolean; disable_forwarding?: boolean
  })
  taildrop_directory?: string
}

export type RuleSet = NativeObject & {
  type?: 'remote' | 'local' | 'inline'
  tag: string
  format?: string
  path?: string
  url?: string
  http_client?: string
  initial_path?: string
  update_interval?: string
  rules?: Rule[]
}

export type ConfigValues = {
  log: NativeObject & { disabled?: boolean; timestamp?: boolean; level?: string }
  ntp: NativeObject & DialOptions & { enabled?: boolean; server?: string; server_port?: number; interval?: string }
  cache_file: NativeObject & {
    enabled?: boolean; path?: string; cache_id?: string; store_fakeip?: boolean; store_dns?: boolean
    buffer_size?: number | string; flush_interval?: string
  }
  clash_api: NativeObject & {
    external_controller?: string; secret?: string; default_mode?: string; external_ui?: string
    external_ui_download_url?: string; external_ui_download_detour?: OutboundReference
    access_control_allow_origin?: Listable<string>; access_control_allow_private_network?: boolean
  }
  service: NativeObject & ListenOptions & {
    type: 'api'; secret?: string; access_control_allow_origin?: Listable<string>
    access_control_allow_private_network?: boolean; dashboard?: NativeObject; tls?: NativeObject
  }
  http_client: NativeObject & DialOptions & {
    tag?: string; version?: number; disable_version_fallback?: boolean; headers?: Headers; tls?: NativeObject
    connection_rotation_interval?: string
  }
  dns: NativeObject & {
    final?: string; strategy?: string; optimistic?: boolean | NativeObject; timeout?: string
    reverse_mapping?: boolean; client_subnet?: string; disable_cache?: boolean; disable_expire?: boolean; cache_capacity?: number
  }
  dns_server: NativeObject & DialOptions & {
    type: string; tag?: string; server?: string; server_port?: number; prefer_go?: boolean; neighbor_domain?: Listable<string>
    tls?: NativeObject; path?: string; headers?: Headers
    endpoint?: string; accept_default_resolvers?: boolean; accept_search_domain?: boolean; inet4_range?: string; inet6_range?: string
  }
  outbound: Outbound
  endpoint: Endpoint
  route: NativeObject & {
    auto_detect_interface?: boolean; default_interface?: string; default_mark?: number | string
    final?: OutboundReference; find_process?: boolean; find_neighbor?: boolean; dhcp_lease_files?: Listable<string>
    default_http_client?: string; default_domain_resolver?: Resolver
  }
  rule_set: RuleSet
  route_rule: Rule
  dns_rule: Rule
}
