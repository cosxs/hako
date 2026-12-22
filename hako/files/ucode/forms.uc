'use strict';
import { GROUPS, array, extension_keys } from 'hako.native';
// The web forms use strings and lists. These conversions are used only by
// the editor and the one-time migration, never to regenerate a native profile.
function bool(value) {
  return value in [ '1', 'true', 'yes', 'on' ];
}

function list(value) {
  if (type(value) == 'array')
    return value;

  return (value != null && value != '') ? [ value ] : [];
}

// a list, or null when it is empty
function nonempty(value) {
  const items = list(value);
  return length(items) ? items : null;
}

function number(value) {
  const n = int(value);
  return (value != null && value != '' && n == n) ? n : null;
}

function merge(target, source) {
  for (let key, value in source)
    target[key] = value;

  return target;
}

// drop null values recursively, so options that are not set are left out
function clean(value) {
  if (type(value) == 'object') {
    const result = {};
    for (let key, item in value) {
      item = clean(item);
      if (item != null)
        result[key] = item;
    }
    return result;
  }

  if (type(value) == 'array')
    return map(filter(value, (item) => item != null), clean);

  return value;
}

// singleton objects: options are sing-box fields, converted by these types

const LOG_FIELDS = {
  disabled: 'bool', level: 'string', output: 'string', timestamp: 'bool'
};

const CLASH_API_FIELDS = {
  external_controller: 'string', external_ui: 'string', external_ui_download_url: 'string',
  external_ui_download_detour: 'outbound', secret: 'string', default_mode: 'string',
  access_control_allow_origin: 'list', access_control_allow_private_network: 'bool'
};

const CACHE_FILE_FIELDS = {
  enabled: 'bool', path: 'string', cache_id: 'string', store_fakeip: 'bool', store_dns: 'bool',
  buffer_size: 'size', flush_interval: 'string'
};

// "outbound" and "dns_server" fields refer to another section by name or tag
const DNS_FIELDS = {
  final: 'dns_server', strategy: 'string', disable_cache: 'bool', disable_expire: 'bool',
  cache_capacity: 'number', optimistic: 'bool', optimistic_timeout: 'hako', timeout: 'string',
  reverse_mapping: 'bool', client_subnet: 'string', custom_rules: 'hako'
};

// the dial fields of ntp written as JSON in dial_fields go over detour and
// domain_resolver, options of their own of earlier versions
const NTP_FIELDS = {
  enabled: 'bool', server: 'string', server_port: 'number', interval: 'string',
  detour: 'detour', domain_resolver: 'dns_server', dial_fields: 'hako'
};

const ROUTE_FIELDS = {
  final: 'outbound', default_domain_resolver: 'dns_server', default_domain_resolver_fields: 'hako', auto_detect_interface: 'hako',
  find_process: 'bool', find_neighbor: 'bool', dhcp_lease_files: 'list', default_http_client: 'http_client'
};

// array elements: inbounds, http clients, rule sets and rules

const INBOUND_FIELDS = {
  tag: 'string', type: 'string', listen: 'string', listen_port: 'number', network: 'string',
  bind_interface: 'string', routing_mark: 'mark', reuse_addr: 'bool', netns: 'string',
  tcp_fast_open: 'bool', tcp_multi_path: 'bool', disable_tcp_keep_alive: 'bool',
  tcp_keep_alive: 'string', tcp_keep_alive_interval: 'string', udp_fragment: 'bool',
  // Listen detour names an inbound, unlike the dial field of an outbound.
  detour: 'string',
  interface_name: 'string', address: 'list', mtu: 'number',
  auto_route: 'bool', auto_redirect: 'bool', stack: 'string', dns_mode: 'string',
  exclude_mptcp: 'flag', strict_route: 'flag', multi_queue: 'flag',
  route_address: 'list', route_exclude_address: 'list',
  route_address_set: 'rule_sets', route_exclude_address_set: 'rule_sets',
  include_interface: 'list', exclude_interface: 'list',
  include_mac_address: 'list', exclude_mac_address: 'list', exclude_uid: 'numbers',
  udp_timeout: 'string', udp_mapping: 'string', udp_filtering: 'string', udp_nat_max: 'number',
  users: 'hako'
};

const RULE_SET_FIELDS = {
  tag: 'string', type: 'string', format: 'string', url: 'string', path: 'string',
  initial_path: 'string', http_client: 'http_client', update_interval: 'string', rules: 'json_list'
};

// match fields shared by dns and route rules
const MATCH_FIELDS = {
  domain: 'list', domain_suffix: 'list', domain_keyword: 'list', domain_regex: 'list',
  interface_address: 'json_object', default_interface_address: 'list',
  dns_server_address: 'json_object', dns_search_domain: 'json_object',
  ip_cidr: 'list', ip_is_private: 'bool', source_ip_cidr: 'list', rule_set: 'rule_sets',
  rule_set_ip_cidr_match_source: 'bool', clash_mode: 'string', invert: 'bool'
};

const DNS_RULE_FIELDS = merge({
  comment: 'hako', builtin: 'hako',
  action: 'string', server: 'dns_server', tag: 'string', timeout: 'string',
  disable_cache: 'bool', rewrite_ttl: 'number', query_type: 'list', match_response: 'match_response',
  response_rcode: 'dns_rcode', rcode: 'dns_rcode', preferred_by: 'list', ip_accept_any: 'bool'
}, MATCH_FIELDS);

// what a route rule matches, and so a rule of a logical one
const ROUTE_MATCH_FIELDS = merge({
  inbound: 'list', ip_version: 'number', auth_user: 'list', protocol: 'list', client: 'list', network: 'list',
  process_name: 'list', process_path: 'list', process_path_regex: 'list',
  user: 'list', user_id: 'numbers', gateway_mac_address: 'list',
  port: 'numbers', port_range: 'list', source_port: 'numbers', source_port_range: 'list',
  source_ip_is_private: 'bool', source_mac_address: 'list', source_hostname: 'list'
}, MATCH_FIELDS);

// a logical rule has type, mode and an id, which its rules name
const ROUTE_RULE_FIELDS = merge({
  type: 'string', mode: 'string', id: 'string',
  action: 'string', outbound: 'outbound', method: 'string', no_drop: 'bool',
  override_address: 'string', override_port: 'number', network_strategy: 'string', fallback_delay: 'string',
  udp_disable_domain_unmapping: 'bool', udp_connect: 'bool', udp_timeout: 'string',
  tls_fragment: 'string', tls_fragment_fallback_delay: 'string', tls_spoof: 'string', tls_spoof_method: 'string',
  sniffer: 'list', timeout: 'string', server: 'dns_server', strategy: 'string',
  disable_cache: 'bool', disable_optimistic_cache: 'bool', rewrite_ttl: 'number', client_subnet: 'string',
  comment: 'hako', builtin: 'hako'
}, ROUTE_MATCH_FIELDS);

// a rule of a logical rule: the conditions of a standard rule, or any rule
// written as JSON in json; rule is the id of its logical rule
const ROUTE_SUBRULE_FIELDS = merge({
  rule: 'hako', json: 'hako'
}, ROUTE_MATCH_FIELDS);

// HTTP clients, DNS and transports store "Name: value" rows. Repeated
// names produce a list of values.
function headers(section, option) {
  let result = null;

  for (let item in list(section[option])) {
    const m = match(item, /^([^:]+):(.*)$/);
    const name = m ? trim(m[1]) : null;
    if (!name) {
      warn(`hako: ${section['.type']} ${section['.name']}: skipping ${option} '${item}': expecting "Name: value"\n`);
      continue;
    }

    const value = trim(m[2]);
    result ??= {};
    if (result[name] == null)
      result[name] = value;
    else if (type(result[name]) == 'array')
      push(result[name], value);
    else
      result[name] = [ result[name], value ];
  }

  return result;
}

// a size such as 6MB or 64 MB, or a number of bytes
function size(value) {
  return match(value ?? '', /^[0-9]+$/) ? int(value) : value;
}

// An option stored as a native JSON object. Empty or invalid options yield null.
function json_fields(section, option) {
  if (!section[option])
    return null;

  let fields;
  try {
    fields = json(section[option]);
  }
  catch (e) {
    warn(`hako: ${section['.type']} ${section['.name']}: skipping ${option}: ${e}\n`);
    return null;
  }

  if (type(fields) != 'object') {
    warn(`hako: ${section['.type']} ${section['.name']}: skipping ${option}: not an object\n`);
    return null;
  }

  return fields;
}

// convert the options of a section by a field table; "enabled" is the UCI
// switch of array elements unless the object has a field of that name, and
// "hidden" is not a field: it hides a section in Hako.
function convert(section, fields, where, refs) {
  const result = {};
  for (let key, value in section) {
    if (substr(key, 0, 1) == '.' || value == '' || key == 'hidden' || (key == 'enabled' && !fields.enabled))
      continue;

    if (!fields[key]) continue;
    switch (fields[key]) {
    case 'bool':
      result[key] = bool(value);
      break;

    // Off is the core default for these opt-in switches.
    case 'flag':
      if (bool(value))
        result[key] = true;
      break;

    case 'number':
      result[key] = number(value);
      break;

    case 'mark':
      if (!match(value, /^(0x[0-9a-f]+|[0-9]+)$/i) || +value > 0xffffffff)
        die('routing_mark 必须是 32 位无符号整数');
      result[key] = match(value, /^0x/i) ? value : int(value, 10);
      break;

    case 'size':
      result[key] = size(value);
      break;

    case 'numbers':
      result[key] = filter(map(list(value), number), (n) => n != null);
      break;

    case 'list':
      result[key] = list(value);
      break;

    case 'string':
      result[key] = value;
      break;

    // options of Hako that are read elsewhere, not copied
    case 'hako':
      break;

    case 'json_object':
      result[key] = json_fields(section, key);
      break;

    // JSON written as it is, such as the rules of an inline rule set;
    // one object is a list of one
    case 'json_list':
      try {
        const parsed = json(value);
        result[key] = (type(parsed) == 'object') ? [ parsed ] : parsed;
      }
      catch (e) {
        warn(`hako: ${where}: ${key}: ${e}\n`);
      }
      break;

    case 'dns_rcode':
      result[key] = match(value, /^[0-9]+$/) ? int(value, 10) : uc(value);
      break;

    // true for the latest evaluate action without a tag, or that tag
    case 'match_response':
      result[key] = (value in [ '1', 'true' ]) ? true : value;
      break;

    case 'outbound':
    case 'detour':
    case 'dns_server':
    case 'http_client':
      result[key] = refs[fields[key]](value);
      break;

    case 'rule_sets':
      result[key] = filter(map(list(value), refs.rule_set), (tag) => tag != null);
      if (!length(result[key]))
        result[key] = null;
      break;

    default:
      warn(`hako: ${where}: unsupported option '${key}'\n`);
    }
  }

  return result;
}

function tag(section) {
  return section.tag || section['.name'];
}

// tls_fields: more TLS fields written as JSON, which go over the options
function tls(section, required) {
  if (!required && !bool(section.tls_enabled))
    return null;

  const reality = bool(section.tls_reality_enabled);
  const fingerprint = section.tls_utls_fingerprint || (reality ? 'chrome' : null);

  const options = merge({
    enabled: true,
    server_name: section.tls_server_name,
    insecure: bool(section.tls_insecure) || null,
    utls: fingerprint ? { enabled: true, fingerprint: fingerprint } : null,
    reality: reality ? {
      enabled: true,
      public_key: section.tls_reality_public_key,
      short_id: section.tls_reality_short_id
    } : null
  }, json_fields(section, 'tls_fields'));
  if (required)
    options.enabled = true;
  return options;
}

// transport_host is a list for http; httpupgrade takes the first host
function transport(section) {
  const hosts = list(section.transport_host);

  switch (section.transport_type) {
  case 'http':
    return {
      type: 'http',
      host: length(hosts) ? hosts : null,
      path: section.transport_path,
      method: section.transport_method,
      headers: headers(section, 'transport_headers'),
      idle_timeout: section.transport_idle_timeout,
      ping_timeout: section.transport_ping_timeout
    };

  case 'ws':
    return {
      type: 'ws',
      path: section.transport_path,
      headers: headers(section, 'transport_headers'),
      max_early_data: number(section.transport_max_early_data),
      early_data_header_name: section.transport_early_data_header_name
    };

  case 'httpupgrade':
    return { type: 'httpupgrade', host: hosts[0], path: section.transport_path, headers: headers(section, 'transport_headers') };

  case 'grpc':
    return {
      type: 'grpc',
      service_name: section.transport_service_name,
      idle_timeout: section.transport_idle_timeout,
      ping_timeout: section.transport_ping_timeout,
      permit_without_stream: bool(section.transport_permit_without_stream) || null
    };

  case 'quic':
    return { type: 'quic' };
  }

  return null;
}

// multiplex, for shadowsocks, vmess, vless and trojan
function multiplex(section) {
  if (!bool(section.multiplex_enabled))
    return null;

  return {
    enabled: true,
    protocol: section.multiplex_protocol,
    max_connections: number(section.multiplex_max_connections),
    min_streams: number(section.multiplex_min_streams),
    max_streams: number(section.multiplex_max_streams),
    padding: bool(section.multiplex_padding) || null,
    brutal: bool(section.multiplex_brutal_enabled) ? {
      enabled: true,
      up_mbps: number(section.multiplex_brutal_up_mbps),
      down_mbps: number(section.multiplex_brutal_down_mbps)
    } : null
  };
}

// hysteria2 hops over port ranges instead of one port
function hopping(section) {
  const ranges = list(section.server_ports);
  if (!length(ranges))
    return {};

  return {
    server_port: null,
    server_ports: ranges,
    hop_interval: section.hop_interval,
    hop_interval_max: section.hop_interval_max
  };
}

// HTTP clients, HTTP CONNECT and QUIC nodes share these transport fields.
function http_transport(section, version) {
  if (version == 1)
    return {};
  return {
    initial_packet_size: version == 3 ? number(section.initial_packet_size) : null,
    disable_path_mtu_discovery: (version == 3 && bool(section.disable_path_mtu_discovery)) || null,
    idle_timeout: section.idle_timeout,
    keep_alive_period: section.keep_alive_period,
    stream_receive_window: size(section.stream_receive_window),
    connection_receive_window: size(section.connection_receive_window),
    max_concurrent_streams: number(section.max_concurrent_streams)
  };
}

// a hysteria2 server reached through a realm instead of its address; the
// http client is a reference, turned into its tag once those are known
function realm(section) {
  if (!section.realm_server_url)
    return null;

  return {
    server_url: section.realm_server_url,
    token: section.realm_token,
    realm_id: section.realm_realm_id,
    stun_servers: nonempty(section.realm_stun_servers),
    ip_version: number(section.realm_ip_version),
    port_mapping: number(section.realm_ip_version) != 6 && bool(section.realm_port_mapping_enabled) ? {
      enabled: true,
      timeout: section.realm_port_mapping_timeout,
      lifetime: section.realm_port_mapping_lifetime
    } : null,
    http_client: section.realm_http_client
  };
}

// Preserve the boolean shorthand for configurations without a version.
function udp_over_tcp(section) {
  if (!bool(section.udp_over_tcp))
    return null;
  const version = number(section.udp_over_tcp_version);
  return version == null ? true : { enabled: true, version: version };
}

function proxy_outbound(section) {
  const outbound = {
    type: section.type,
    tag: tag(section),
    server: section.server,
    server_port: number(section.server_port)
  };

  switch (section.type) {
  case 'direct':
    return { type: 'direct', tag: tag(section) };

  case 'shadowsocks':
    return merge(outbound, {
      method: section.method,
      password: section.password,
      plugin: section.plugin,
      plugin_opts: section.plugin ? section.plugin_opts : null,
      network: section.network,
      udp_over_tcp: udp_over_tcp(section),
      multiplex: bool(section.udp_over_tcp) ? null : multiplex(section)
    });

  case 'vmess':
    return merge(outbound, {
      uuid: section.uuid,
      security: section.security,
      alter_id: number(section.alter_id),
      global_padding: bool(section.global_padding) || null,
      authenticated_length: bool(section.authenticated_length) || null,
      packet_encoding: section.packet_encoding,
      network: section.network,
      tls: tls(section),
      transport: transport(section),
      multiplex: multiplex(section)
    });

  case 'vless':
    return merge(outbound, {
      uuid: section.uuid,
      flow: section.flow,
      // Omitted means xudp. UCI needs a marker for the explicit empty string.
      packet_encoding: section.packet_encoding == 'disabled' ? '' : section.packet_encoding,
      network: section.network,
      tls: tls(section),
      transport: transport(section),
      multiplex: multiplex(section)
    });

  case 'trojan':
    return merge(outbound, {
      password: section.password,
      network: section.network,
      tls: tls(section),
      transport: transport(section),
      multiplex: multiplex(section)
    });

  // a realm takes the place of the address of the server
  case 'hysteria2': {
    const gecko = (section.obfs_type == 'gecko');
    const via = realm(section);

    return merge(merge(merge(outbound, {
      password: section.password,
      up_mbps: number(section.up_mbps),
      down_mbps: number(section.down_mbps),
      obfs: (section.obfs_type || section.obfs_password) ? {
        type: section.obfs_type || 'salamander',
        password: section.obfs_password,
        min_packet_size: gecko ? number(section.obfs_min_packet_size) : null,
        max_packet_size: gecko ? number(section.obfs_max_packet_size) : null
      } : null,
      network: section.network,
      bbr_profile: section.bbr_profile,
      brutal_debug: bool(section.brutal_debug) || null,
      disable_chrome_parrot: bool(section.disable_chrome_parrot) || null,
      realm: via,
      tls: tls(section, true)
    }), http_transport(section, 3)), via ? { server: null, server_port: null } : hopping(section));
  }

  case 'tuic':
    return merge(merge(outbound, {
      uuid: section.uuid,
      password: section.password,
      congestion_control: section.congestion_control,
      udp_relay_mode: bool(section.udp_over_stream) ? null : section.udp_relay_mode,
      udp_over_stream: bool(section.udp_over_stream) || null,
      zero_rtt_handshake: bool(section.zero_rtt_handshake) || null,
      heartbeat: section.heartbeat,
      network: section.network,
      tls: tls(section, true)
    }), http_transport(section, 3));

  case 'anytls':
    return merge(outbound, {
      password: section.password,
      idle_session_check_interval: section.idle_session_check_interval,
      idle_session_timeout: section.idle_session_timeout,
      min_idle_session: number(section.min_idle_session),
      client_metadata: section.client_metadata,
      tls: tls(section, true)
    });

  // NaiveProxy in beta.3 uses Cronet, with a limited set of TLS options
  // and its own receive windows instead of the generic QUIC options.
  case 'naive': {
    const over_quic = bool(section.quic);
    const secure = json_fields(section, 'tls_fields') ?? {};

    return merge(outbound, {
      username: section.username,
      password: section.password,
      insecure_concurrency: number(section.insecure_concurrency),
      extra_headers: headers(section, 'extra_headers'),
      stream_receive_window: size(section.stream_receive_window),
      udp_over_tcp: udp_over_tcp(section),
      quic: over_quic || null,
      quic_congestion_control: over_quic ? section.quic_congestion_control : null,
      quic_session_receive_window: over_quic ? size(section.quic_session_receive_window) : null,
      tls: {
        enabled: true,
        server_name: secure.server_name ?? section.tls_server_name,
        certificate: secure.certificate,
        certificate_path: secure.certificate_path,
        ech: secure.ech
      }
    });
  }

  // Version 4 supports HTTP and TLS obfuscation. Version 6 uses mode.
  case 'snell': {
    const version = number(section.version);

    return merge(outbound, {
      version: version,
      psk: section.psk,
      userkey: section.userkey,
      reuse: bool(section.reuse) || null,
      network: section.network,
      obfs_mode: (version == 4) ? section.obfs_mode : null,
      obfs_host: (version == 4 && section.obfs_mode in [ 'http', 'tls' ]) ? section.obfs_host : null,
      mode: (version == 6) ? section.mode : null
    });
  }

  case 'ssh':
    return merge(outbound, {
      user: section.user,
      password: section.password,
      // Keep PEM line breaks, including the empty line after key headers.
      private_key: section.private_key ? split(join('\n', list(section.private_key)), '\n') : null,
      private_key_path: section.private_key_path,
      private_key_passphrase: section.private_key_passphrase,
      host_key: nonempty(section.host_key),
      host_key_algorithms: nonempty(section.host_key_algorithms),
      client_version: section.client_version,
      cipher: nonempty(section.cipher),
      mac: nonempty(section.mac),
      kex_algorithm: nonempty(section.kex_algorithm)
    });

  case 'socks':
    return merge(outbound, {
      version: section.version,
      username: section.username,
      password: (!section.version || section.version == '5') ? section.password : null,
      network: section.network,
      udp_over_tcp: udp_over_tcp(section)
    });

  case 'http': {
    const version = number(section.version);
    const request = headers(section, 'headers');
    const hasHost = length(filter(keys(request ?? {}), (key) => lc(key) == 'host'));
    const effective = version || ((section.path || hasHost) ? 1 : 2);
    return merge(merge(outbound, {
      username: section.username,
      password: section.password,
      path: section.path,
      headers: request,
      version: version || null,
      disable_version_fallback: bool(section.disable_version_fallback) || null,
      tls: tls(section)
    }), http_transport(section, effective));
  }
  }

  warn(`hako: skipping outbound ${section['.name']}: unsupported type '${section.type}'\n`);
  return null;
}

const REMOTE_DNS_TYPES = [ 'udp', 'tcp', 'tls', 'quic', 'https', 'h3' ];
const HTTPS_DNS_TYPES = [ 'https', 'h3' ];

function dns_tls(section) {
  if (!(section.type in [ 'tls', 'quic' ]) && !(section.type in HTTPS_DNS_TYPES))
    return null;

  const options = {};
  if (section.tls_server_name)
    options.server_name = section.tls_server_name;
  if (bool(section.tls_insecure))
    options.insecure = true;

  merge(options, json_fields(section, 'tls_fields'));
  // These transports always enable TLS. Nested switches belong to their own options.
  delete options.enabled;
  return length(keys(options)) ? options : null;
}

function dns_server(section, refs) {
  const server = { type: section.type, tag: tag(section) };

  if (section.type == 'fakeip')
    return merge(server, { inet4_range: section.inet4_range, inet6_range: section.inet6_range });

  // dial fields, shared by local and remote servers
  merge(server, {
    detour: refs.detour(section.detour),
    domain_resolver: refs.dns_server(section.domain_resolver)
  });

  // As for NTP, the shared dial editor takes precedence over legacy UCI references.
  merge(server, json_fields(section, 'dial_fields'));

  if (section.type == 'local') {
    server.prefer_go = bool(section.prefer_go) || null;
    server.neighbor_domain = nonempty(section.neighbor_domain);
    return server;
  }

  if (section.type in REMOTE_DNS_TYPES) {
    const https = section.type in HTTPS_DNS_TYPES;
    return merge(server, {
      server: section.server,
      server_port: number(section.server_port),
      path: https ? section.path : null,
      headers: https ? headers(section, 'headers') : null,
      tls: dns_tls(section)
    });
  }

  warn(`hako: skipping dns_server ${section['.name']}: unsupported type '${section.type}'\n`);
  return null;
}
function http_client(section) {
  const version = number(section.version);

  return merge(merge({
    tag: tag(section),
    version: version,
    disable_version_fallback: bool(section.disable_version_fallback) || null,
    headers: headers(section, 'headers'),
    tls: json_fields(section, 'tls_fields')
  }, http_transport(section, version)), json_fields(section, 'dial_fields'));
}

// the sing-box API, as services of type api: the fields used most are
// options, the others written as JSON and put over them
function api_service(section, refs) {
  return clean(merge({
    type: 'api',
    tag: section.tag,
    listen: section.listen,
    listen_port: number(section.listen_port),
    secret: section.secret,
    access_control_allow_origin: nonempty(section.access_control_allow_origin),
    access_control_allow_private_network: bool(section.access_control_allow_private_network) || null,
    dashboard: bool(section.dashboard) ? {
      enabled: true,
      path: section.dashboard_path,
      download_url: section.dashboard_download_url,
      http_client: section.dashboard_http_client ? refs.http_client(section.dashboard_http_client) : null,
      update_interval: section.dashboard_update_interval
    } : null,
    tls: json_fields(section, 'tls_fields')
  }, json_fields(section, 'extra_fields') ?? {}));
}

const TABLES = {
  log: LOG_FIELDS, cache_file: CACHE_FILE_FIELDS, clash_api: CLASH_API_FIELDS,
  dns: DNS_FIELDS, ntp: NTP_FIELDS, route: ROUTE_FIELDS, inbound: INBOUND_FIELDS,
  rule_set: RULE_SET_FIELDS, dns_rule: DNS_RULE_FIELDS, route_rule: ROUTE_RULE_FIELDS,
  route_subrule: ROUTE_SUBRULE_FIELDS
};

function refs_for(rows) {
  function resolver(kind) {
    const tags = {};
    for (let s in rows)
      if (s['.type'] == kind) tags[s['.name']] = tag(s);
    return (v) => v == null ? null : (tags[v] ?? v);
  }
  return {
    outbound: resolver('outbound'), detour: resolver('outbound'),
    dns_server: resolver('dns_server'), http_client: resolver('http_client'),
    rule_set: resolver('rule_set')
  };
}

// Convert exactly one edited form into its native fields.
function encode(s, refs) {
  const k = s['.type'];
  if (k == 'dns_server') return clean(dns_server(s, refs));
  if (k == 'http_client') return clean(http_client(s));
  if (k == 'service') return api_service(s, refs);
  if (k == 'outbound') {
    if (!(s.type in GROUPS)) {
      const node = proxy_outbound(s);
      if (node?.realm?.http_client) node.realm.http_client = refs.http_client(node.realm.http_client);
      return node ? clean(merge(node, json_fields(s, 'dial_fields'))) : null;
    }
    const o = {
      type: s.type, tag: tag(s), outbounds: map(list(s.outbounds), refs.outbound),
      interrupt_exist_connections: bool(s.interrupt_exist_connections) || null
    };
    if (s.type == 'selector') o.default = refs.outbound(s.default);
    else merge(o, { url: s.url, interval: s.interval, tolerance: number(s.tolerance), idle_timeout: s.idle_timeout });
    return clean(o);
  }
  if (s.json && k in [ 'dns_rule', 'route_subrule' ]) return json(s.json);
  const o = convert(s, TABLES[k], k, refs);
  if (k == 'route_rule') delete o.id;
  if (k == 'ntp') merge(o, json_fields(s, 'dial_fields'));
  if (k == 'dns' && o.optimistic && s.optimistic_timeout)
    o.optimistic = { enabled: true, timeout: s.optimistic_timeout };
  if (k == 'route' && o.default_domain_resolver && s.default_domain_resolver_fields)
    o.default_domain_resolver = { ...json(s.default_domain_resolver_fields), server: o.default_domain_resolver };
  if (k == 'inbound' && s.type == 'mixed') {
    if (s.users != null) {
      // A parse failure must never turn authentication off.
      try { o.users = json(s.users); }
      catch (e) { die('用户列表格式错误'); }
      if (type(o.users) != 'array' || index(o.users, null) >= 0) die('用户列表格式错误');
    }
    // v8 UCI profiles stored one pair directly on the inbound.
    else if (s.username && s.password) o.users = [ { username: s.username, password: s.password } ];
  }
  return clean(o);
}

const DIAL = split('detour domain_resolver connect_timeout bind_interface inet4_bind_address inet6_bind_address routing_mark netns bind_address_no_port reuse_addr tcp_fast_open tcp_multi_path disable_tcp_keep_alive udp_fragment tcp_keep_alive tcp_keep_alive_interval', ' ');

function scalar(v) {
  if (type(v) == 'bool') return v ? '1' : '0';
  if (type(v) in [ 'array', 'object' ]) return sprintf('%J', v);
  return '' + v;
}

function flatten(o, target, prefix) {
  for (let key, v in o ?? {}) {
    if (v == null) continue;
    const name = (prefix || '') + key;
    if (key in [ 'headers', 'extra_headers' ] && type(v) == 'object') {
      const rows = [];
      for (let header, values in v)
        for (let item in array(values)) push(rows, `${header}: ${item}`);
      target[name] = rows;
    }
    else if (type(v) == 'object' && key in [ 'transport', 'multiplex', 'brutal', 'realm', 'port_mapping', 'obfs' ])
      flatten(v, target, name + '_');
    else if (key == 'tls') {
      target.tls_fields = scalar(v);
      if (v.enabled) target.tls_enabled = '1';
    }
    else if (type(v) == 'object' && key in [ 'udp_over_tcp', 'dashboard', 'optimistic' ]) {
      target[name] = scalar(!!v.enabled);
      for (let prop, part in v)
        if (prop != 'enabled') target[name + '_' + prop] = scalar(part);
    }
    else if (key == 'default_domain_resolver' && type(v) == 'object') {
      const fields = { ...v };
      delete fields.server;
      target[name] = v.server;
      target.default_domain_resolver_fields = scalar(fields);
    }
    else if (key == 'rules') target[name] = scalar(v);
    else if (type(v) == 'array') target[name] = map(v, scalar);
    else target[name] = scalar(v);
  }
}

function to_form(item, refs) {
  const k = item.kind, v = { ...item.value };
  const s = { '.type': k in [ 'clash_api', 'cache_file' ] ? 'experimental' : k,
    '.name': item.id, '.anonymous': false, ...item.extra };
  if (k == 'dns_rule') {
    s.json = scalar(v);
    return s;
  }
  if (k == 'route' || k == 'dns' || k == 'route_rule') {
    delete v.rules;
    if (k == 'route') delete v.rule_set;
    if (k == 'dns') delete v.servers;
  }
  if (k == 'inbound' && v.type == 'mixed' && v.users != null) {
    s.users = scalar(v.users);
    delete v.users;
  }
  if (k in [ 'http_client', 'dns_server', 'outbound', 'ntp' ]) {
    const dial = {};
    for (let key in DIAL) {
      if (v[key] != null) dial[key] = v[key];
      delete v[key];
    }
    if (length(keys(dial))) s.dial_fields = scalar(dial);
  }
  if (k == 'service') {
    const extra = {};
    for (let key, value in v)
      if (!(key in [ 'type', 'tag', 'listen', 'listen_port', 'secret', 'access_control_allow_origin', 'access_control_allow_private_network', 'dashboard', 'tls' ])) {
        extra[key] = value;
        delete v[key];
      }
    if (length(keys(extra))) s.extra_fields = scalar(extra);
  }
  flatten(v, s);
  if (k == 'route_rule' && v.type == 'logical') s.id = item.id;
  if (k == 'outbound') {
    if (v.type == 'vless' && v.packet_encoding === '') s.packet_encoding = 'disabled';
    if (s.outbounds) s.outbounds = map(list(s.outbounds), refs.outbound);
    if (s.default) s.default = refs.outbound(s.default);
    if (s.include_other_group) s.include_other_group = map(list(s.include_other_group), refs.outbound);
    if (s.realm_http_client) s.realm_http_client = refs.http_client(s.realm_http_client);
  }
  if (s.dashboard_http_client) s.dashboard_http_client = refs.http_client(s.dashboard_http_client);
  for (let key, field in TABLES[k] ?? {}) {
    if (!s[key]) continue;
    if (field == 'rule_sets') s[key] = map(list(s[key]), refs.rule_set);
    else if (field in [ 'outbound', 'detour', 'dns_server', 'http_client' ]) s[key] = refs[field](s[key]);
  }
  return s;
}

function forms(items) {
  function resolver(kind) {
    const ids = {};
    for (let item in items)
      if (item.kind == kind && item.value.tag) ids[item.value.tag] = item.id;
    return (tag) => ids[tag] ?? tag;
  }
  const refs = {
    outbound: resolver('outbound'), detour: resolver('outbound'), rule_set: resolver('rule_set'),
    dns_server: resolver('dns_server'), http_client: resolver('http_client')
  };
  const rows = [];
  for (let item in items) {
    const row = to_form(item, refs);
    if (row['.type'] == 'experimental') row['.name'] = item.kind;
    push(rows, row);
    if (item.kind == 'route_rule' && item.value.type == 'logical')
      for (let i, child in item.value.rules ?? [])
        push(rows, { '.type': 'route_subrule', '.name': item.id + '_' + i, '.anonymous': false, rule: item.id, json: scalar(child) });
  }
  for (let i, row in rows) row['.index'] = i;
  return rows;
}

function form_item(row, refs, rows) {
  const kind = row['.type'] == 'experimental' ? row['.name'] : row['.type'];
  const extra = {};
  for (let k in extension_keys(kind))
    if (row[k] != null) extra[k] = row[k];
  if (extra.include_other_group) extra.include_other_group = map(list(extra.include_other_group), refs.outbound);
  const value = encode({ ...row, '.type': kind }, refs);
  if (!value) die(`不支持编辑 ${row.type ?? kind}，请编辑原始 JSON`);
  if (kind == 'route_rule' && value.type == 'logical')
    value.rules = map(filter(rows, (s) => s['.type'] == 'route_subrule' && s.rule == row.id), (s) => encode(s, refs));
  return { id: row['.name'], kind, value, extra };
}

// Apply a form delta over the original, including any fields which this
// version of the UI doesn't know. Never reserialize unrelated items via a form.
function patch_fields(original, before, after) {
  if (sprintf('%J', before) == sprintf('%J', after)) return original;
  if (type(before) != 'object' || type(after) != 'object' || type(original) != 'object' ||
      before.type != after.type) return after;
  const result = { ...original };
  for (let key in uniq([ ...keys(before), ...keys(after) ])) {
    if (!exists(after, key)) {
      // An off switch is serialized as absent by several forms.
      if (original[key] !== false && original[key] !== '') delete result[key];
    }
    else if (!exists(before, key) || sprintf('%J', before[key]) != sprintf('%J', after[key]))
      result[key] = patch_fields(original[key], before[key], after[key]);
  }
  return result;
}

export { forms, form_item, refs_for, patch_fields };
