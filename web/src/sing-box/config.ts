import type { DialOptions, Headers, Listable, Resolver } from '@/sing-box/shared/dial'
import type { ListenOptions } from '@/sing-box/shared/listen'

// Native objects can have additional properties from newer cores. An editor
// only owns the fields it renders. Child collections have independent item IDs.
export type NativeObject = Record<string, unknown>
export type Rule = NativeObject & {
  type?: string
  mode?: string
  rules?: Rule[]
  invert?: boolean
  action?: string
  outbound?: string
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
  outbounds?: string[]
  default?: string
  interval?: string
  idle_timeout?: string
  interrupt_exist_connections?: boolean
  headers?: Headers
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
    external_ui_download_url?: string; external_ui_download_detour?: string
    access_control_allow_origin?: Listable<string>; access_control_allow_private_network?: boolean
  }
  service: NativeObject & ListenOptions & {
    type: 'api'; secret?: string; access_control_allow_origin?: Listable<string>
    access_control_allow_private_network?: boolean; dashboard?: NativeObject; tls?: NativeObject
  }
  http_client: NativeObject & DialOptions & {
    tag?: string; version?: number; disable_version_fallback?: boolean; headers?: Headers; tls?: NativeObject
  }
  dns: NativeObject & {
    final?: string; strategy?: string; optimistic?: boolean | NativeObject; timeout?: string
    reverse_mapping?: boolean; client_subnet?: string; disable_cache?: boolean; disable_expire?: boolean; cache_capacity?: number
  }
  dns_server: NativeObject & DialOptions & {
    type: string; tag?: string; server?: string; server_port?: number; prefer_go?: boolean; neighbor_domain?: Listable<string>
    tls?: NativeObject; path?: string; headers?: Headers; inet4_range?: string; inet6_range?: string
  }
  outbound: Outbound
  route: NativeObject & {
    auto_detect_interface?: boolean; default_interface?: string; default_mark?: number | string
    final?: string; find_process?: boolean; find_neighbor?: boolean; dhcp_lease_files?: Listable<string>
    default_http_client?: string; default_domain_resolver?: Resolver
  }
  rule_set: RuleSet
  route_rule: Rule
  dns_rule: Rule
}
