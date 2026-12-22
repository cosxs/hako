// Reads the inbounds of a sing-box config that Hako sets up around
// sing-box, shared by inspect.uc (for the shell scripts) and the rpcd plugin
// of LuCI.
//
// import { dns_inbound, tun_route, tun_route_params, router_users, router_groups, router_services, bypass_ids } from 'hako.config';

'use strict';

import { readfile, lsdir, stat } from 'fs';

function first_inbound(config, wanted) {
  for (let inbound in config?.inbounds ?? [])
    if (wanted(inbound))
      return inbound;

  return null;
}

// the (first) tun inbound that sets up routes and nftables rules
function tun_route(config) {
  return first_inbound(config, (inbound) => inbound.type == 'tun' && inbound.auto_route === true);
}

// Explicit DNS listeners must be usable by both redirect protocols.
function dns_listener(config) {
  const matches = filter(config?.inbounds ?? [], (v) => v.tag == 'dns-in');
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
      const hex = replace(mac, /[:.-]/g, '');
      push(macs, join(':', map([ 0, 2, 4, 6, 8, 10 ], (offset) => substr(hex, offset, 2))));
    }
    selection = { key: key, addresses: uniq(macs) };
  }
  return selection;
}

// the route table, rule priority, input and output marks and fallback rule
// priority of that tun inbound, or sing-box's defaults; marks may be written
// as numbers or hex strings, ip prints them in hex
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

// Resolve names on the device. Do not expose any other passwd/group fields.
function accounts(path) {
  const ids = {};
  for (let line in split(readfile(path) ?? '', '\n')) {
    const fields = split(line, ':');
    if (length(fields[0]) && match(fields[2] ?? '', /^[0-9]+$/))
      ids[fields[0]] = +fields[2];
  }
  return ids;
}

function router_users() {
  return accounts(getenv('HAKO_PASSWD') || '/etc/passwd');
}

function router_groups() {
  return accounts(getenv('HAKO_GROUP') || '/etc/group');
}

// procd puts each instance below services/<service>/<instance>. Match the
// parent so adding an instance does not require another rule.
function router_services() {
  const dir = '/sys/fs/cgroup/services';
  const services = {};
  if (!stat('/sys/fs/cgroup/cgroup.controllers'))
    return services;
  for (let name in lsdir(dir) ?? []) {
    if (!match(name, /^[a-zA-Z0-9_][a-zA-Z0-9_.@+-]*$/))
      continue;
    const entry = stat(`${dir}/${name}`);
    if (entry?.type == 'directory')
      services[name] = entry.inode;
  }
  return services;
}

function bypass_ids(entries, ids) {
  const result = [];
  for (let entry in (type(entries) == 'array' ? entries : (entries ? [entries] : []))) {
    const id = match(entry, /^[0-9]+$/) ? +entry : ids[entry];
    if (type(id) == 'int' && id >= 0 && id < 4294967295)
      push(result, id);
  }
  return uniq(result);
}

export { dns_listener, dns_inbound, tun_route, tun_mac_filter, tun_route_params, router_users, router_groups, router_services, bypass_ids };
