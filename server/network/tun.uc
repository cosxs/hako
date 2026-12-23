// Shared TUN, listener and bypass settings for rendering and network checks.
'use strict';

/**
 * @param {object|null} config
 * @param {function} wanted
 */
function first_inbound(config, wanted) {
  for (let inbound in config?.inbounds ?? [])
    if (wanted(inbound))
      return inbound;

  return null;
}

// the (first) tun inbound that sets up routes and nftables rules
/** @param {object|null} config */
function tun_route(config) {
  return first_inbound(config, (inbound) => inbound.type == 'tun' && inbound.auto_route === true);
}

// Explicit DNS listeners must be usable by both redirect protocols.
/** @param {object|null} config */
function dns_listener(config) {
  const inbounds = config?.inbounds;
  if (type(inbounds) != 'array') return null;
  const matches = filter(inbounds, (v) => v.tag == 'dns-in');
  if (!length(matches)) return null;
  const v = matches[0];
  const networks = type(v.network) == 'array' ? v.network : [ v.network ];
  if (length(matches) != 1 || v.type != 'direct' || type(v.listen_port) != 'int' ||
      v.listen_port < 1 || v.listen_port > 65535 ||
      (length(v.network) && !('tcp' in networks && 'udp' in networks)))
    die('dns-in 是内部 DNS 保留标签，仅允许监听 TCP 和 UDP 的 direct 入站');
  return v;
}

// Gateway and loopback DNS redirection belongs only to a managed TUN.
/** @param {object|null} config */
function dns_inbound(config) {
  const tun = tun_route(config);
  if (!tun || tun.dns_mode == 'disabled') return null;
  const inbound = dns_listener(config);
  if (!inbound) return null;

  const listen = inbound.listen;

  return {
    tag: inbound.tag,
    listen: (!listen || listen in [ '::', '0.0.0.0' ]) ? '127.0.0.1' : listen,
    port: inbound.listen_port
  };
}

// The TUN config and the firewall must use the same six-byte source MACs.
// Validate again when reading a running config before emitting nft syntax.
/** @param {object} tun */
function tun_mac_filter(tun) {
  if (!tun)
    return null;
  let selection = null;
  for (let key in [ 'include_mac_address', 'exclude_mac_address' ]) {
    const value = tun[key];
    if (!length(value))
      continue;
    if (selection) {
      warn('hako: include_mac_address and exclude_mac_address are mutually exclusive\n');
      exit(1);
    }
    const macs = [];
    for (let entry in (type(value) == 'array' ? value : [ value ])) {
      const mac = type(entry) == 'string' ? lc(trim(entry)) : '';
      if (!match(mac, /^([0-9a-f]{12}|([0-9a-f]{2}:){5}[0-9a-f]{2}|([0-9a-f]{2}-){5}[0-9a-f]{2}|([0-9a-f]{4}\.){2}[0-9a-f]{4})$/)) {
        warn(`hako: invalid MAC address in ${key}\n`);
        exit(1);
      }
      const digits = replace(mac, /[:.-]/g, '');
      push(macs, join(':', map([ 0, 2, 4, 6, 8, 10 ], (offset) => substr(digits, offset, 2))));
    }
    selection = { key: key, addresses: uniq(macs) };
  }
  return selection;
}

// the route table, rule priority, input and output marks and fallback rule
// priority of that tun inbound, or sing-box's defaults; marks may be written
// as numbers or hex strings, ip prints them in hex
/** @param {object} config */
function tun_route_params(config) {
  const tun = tun_route(config) ?? {};

  return [
    tun.iproute2_table_index ?? 2022,
    tun.iproute2_rule_index ?? 9000,
    sprintf('0x%x', +(tun.auto_redirect_input_mark ?? 0x2023)),
    sprintf('0x%x', +(tun.auto_redirect_output_mark ?? 0x2024)),
    tun.auto_redirect_iproute2_fallback_rule_index ?? 32768
  ];
}

export { dns_listener, dns_inbound, tun_route, tun_mac_filter, tun_route_params };
