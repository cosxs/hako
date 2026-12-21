// Reads the inbounds of a sing-box config that Hako sets up around
// sing-box, shared by inspect.uc (for the shell scripts) and the rpcd plugin
// of LuCI.
//
// import { tproxy_inbound, dns_inbound, tun_route, tun_route_params, router_users, router_groups, router_services, bypass_ids } from 'hako.config';

'use strict';

import { readfile, lsdir, stat } from 'fs';

function first_inbound(config, wanted) {
  for (let inbound in config?.inbounds ?? [])
    if (wanted(inbound))
      return inbound;

  return null;
}

// the (first) tproxy inbound, which needs the firewall Hako sets up
function tproxy_inbound(config) {
  return first_inbound(config, (inbound) => inbound.type == 'tproxy');
}

// the dns inbound, the direct one tagged dns-in: its listen address, as
// dnsmasq reaches it, and port
function dns_inbound(config) {
  const inbound = first_inbound(config, (inbound) => inbound.type == 'direct' && inbound.tag == 'dns-in');
  if (!inbound)
    return null;

  const listen = inbound.listen;

  return {
    tag: inbound.tag,
    listen: (!listen || listen in [ '::', '0.0.0.0' ]) ? '127.0.0.1' : listen,
    port: inbound.listen_port
  };
}

// the (first) tun inbound that sets up routes and nftables rules
function tun_route(config) {
  return first_inbound(config, (inbound) => inbound.type == 'tun' && inbound.auto_route === true);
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

export { tproxy_inbound, dns_inbound, tun_route, tun_mac_filter, tun_route_params, router_users, router_groups, router_services, bypass_ids };
