#!/usr/bin/ucode
// Supplement a managed TUN with gateway DNS, local bypasses and IPv6
// protection. Custom inbound listeners never own firewall rules in Hako.
//
// Usage: firewall.uc <running config> | firewall.uc --watch-services

'use strict';

import { cursor } from 'uci';
import { connect } from 'ubus';
import { readfile } from 'fs';
import { DEVICE } from 'hako.profile';
import { dns_inbound, tun_route, tun_mac_filter, tun_route_params, router_users, router_groups, router_services, bypass_ids } from 'hako.config';

const RUN_CONFIG = ARGV[0];

const uci = cursor(getenv('HAKO_CONFDIR'), getenv('HAKO_SAVEDIR'));
uci.load(DEVICE);

function list(value) {
  if (type(value) == 'array')
    return value;

  return (value != null && value != '') ? [ value ] : [];
}

// procd recreates the cgroup when a service restarts. Only subscribe
// when a service exception is configured, and re-read the list on events.
if (RUN_CONFIG == '--watch-services') {
  const loop = require('uloop');
  loop.init();
  const bus = connect();
  const refresh = loop.timer(-1, () => system('/etc/init.d/hako refresh_firewall >/dev/null 2>&1'));
  const sub = bus.subscriber((event) => {
    if (!(event.type in [ 'instance.start', 'service.stop' ]))
      return;
    const name = event.data?.service;
    if (name && name in list(cursor().get(DEVICE, 'router', 'bypass_service')))
      refresh.set(300);
  });
  if (!sub || !sub.subscribe('service'))
    exit(1);
  loop.run();
  loop.done();
  exit(0);
}

let running = null;
try {
  running = json(readfile(RUN_CONFIG) ?? '');
}
catch (e) {}

// Prefer netifd's lan over the whole LAN zone, which can include VPNs.
// TUN may explicitly select trusted devices, never a WAN or default route.
function devices(include, exclude) {
  const ubus = connect();
  const dump = ubus.call('network.interface', 'dump');
  ubus.disconnect();
  uci.load('network');
  const byName = {};
  const uplinks = [];
  for (let item in dump?.interface ?? []) {
    const device = item.l3_device || item.device;
    if (!device)
      continue;
    byName[item.interface] = device;
    if (match(item.interface, /^wan/i) || length(filter(item.route ?? [], (r) => r.mask == 0)))
      push(uplinks, device);
  }
  function resolve(name) {
    return byName[name] || uci.get('network', name, 'device');
  }

  const lan = uci.get('network', 'lan') == 'interface' ? resolve('lan') : null;
  const trusted = lan ? [lan] : [];
  if (uci.load('firewall')) {
    uci.foreach('firewall', 'zone', (zone) => {
      const wan = match(zone.name ?? '', /^wan/i);
      if (!wan && lan && !length(include)) return;
      if (!wan && zone.name != 'lan' && !(length(include) && uc(zone.input ?? '') == 'ACCEPT'))
        return;
      const target = wan ? uplinks : trusted;
      for (let name in list(zone.network))
        push(target, resolve(name));
      for (let device in list(zone.device))
        push(target, device);
    });
  }

  return filter(uniq(trusted), (device) =>
    type(device) == 'string' && match(device, /^[a-zA-Z0-9_.@+-]{1,15}$/) && device != 'lo' &&
    !(device in uplinks) && !(device in exclude) && (!length(include) || device in include));
}

const tun = tun_route(running);
if (!tun) exit(0);
const dnsPort = dns_inbound(running)?.port;
const isV6 = (address) => index(address, ':') >= 0;
const included = list(tun.include_interface);
const excluded = list(tun.exclude_interface);
const lan = devices(included, excluded);
const allowRouter = (!length(included) || 'lo' in included) && !('lo' in excluded);
const ownMark = tun.auto_redirect ? tun_route_params(running)[3] : null;
const router = uci.get_all(DEVICE, 'router') ?? {};
const routerProxy = allowRouter && router.proxy != '0';
const routerDns = allowRouter && router.dns != '0';
const uids = bypass_ids(router.bypass_user, router_users());
const gids = bypass_ids(router.bypass_group, router_groups());
const services = router.bypass_service ? router_services() : {};

// Only use numeric IDs and service names verified against the cgroup tree.
// The inode also changes the rendered rules when procd recreates a service.
function exceptions(action) {
  let rules = '';
  if (length(uids))
    rules += `
    meta skuid { ${join(', ', uids)} } counter ${action}`;
  if (length(gids))
    rules += `
    meta skgid { ${join(', ', gids)} } counter ${action}`;
  for (let name in uniq(list(router.bypass_service))) {
    if (type(services[name]) == 'int')
      rules += `
    socket cgroupv2 level 2 "services/${name}" counter ${action} comment "cgroup ${services[name]}"`;
    else
      warn(`hako: bypass service unavailable: ${name}\n`);
  }
  return rules;
}

const exempt = exceptions('return');

function elements(values) {
  return length(values) ? `elements = { ${join(', ', values)} }` : '';
}

print(`table inet hako {
  set lan {
    type ifname
    ${elements(map(lan, (device) => `"${device}"`))}
  }
`);

// Filter the same clients as sing-tun, only on incoming LAN traffic. A
// layer-3 tunnel has no Ethernet source to match against an include list.
const mac = tun_mac_filter(tun);
let skipMac = '';
if (mac && length(lan)) {
  print(`
  set tun_macs {
    type ether_addr
    ${elements(mac.addresses)}
  }
`);
  skipMac = mac.key == 'include_mac_address' ? `
    meta iiftype != ether return
    ether saddr != @tun_macs return` : `
    meta iiftype ether ether saddr @tun_macs return`;
}

// sing-box's TUN output hooks start at mangle + 1. A return from a
// different base chain cannot bypass them: set the configured bypass mark
// first. Keep original LAN packets and replies out of this output policy.
if (allowRouter && ownMark) {
  const skip = `meta mark set ${ownMark} return`;
  let rules = exceptions(skip);
  if (!routerDns)
    rules += `
    meta l4proto { tcp, udp } th dport 53 counter ${skip}`;
  if (!routerProxy) {
    if (routerDns)
      rules += '\n    meta l4proto { tcp, udp } th dport 53 return';
    rules += `
    meta l4proto { tcp, udp, icmp, ipv6-icmp } counter ${skip}`;
  }
  if (length(rules))
    print(`
  chain router_output {
    type route hook output priority mangle - 1; policy accept;
    ct direction reply return
    meta mark ${ownMark} return${rules}
  }
`);
}

// IPv6 not taken over: IPv6 connections from the LAN and the router are
// refused, so they fall back to IPv4, which is, instead of going out
// directly. Left alone are the bypassed addresses, link-local and multicast
// ones (DHCPv6 and the like), sing-box and the router bypass list.
// Local connections are refused only when we can identify sing-box traffic.
if (!length(filter(list(tun.address), isV6))) {
  const excluded = filter(list(tun.route_exclude_address), isV6);
  if (length(excluded))
    print(`
  set tun_excluded6 {
    type ipv6_addr
    flags interval
    auto-merge
    ${elements(excluded)}
  }
`);

  if (length(lan))
    print(`
  chain forward_ipv6 {
    type filter hook forward priority filter; policy accept;
    iifname != @lan return${skipMac}
    meta nfproto ipv6 meta l4proto { tcp, udp }${length(excluded) ? ' ip6 daddr != @tun_excluded6' : ''} reject with icmpx no-route
  }
`);

  if (ownMark && routerProxy)
    print(`
  chain output_ipv6 {
    type filter hook output priority filter; policy accept;
    meta nfproto != ipv6 return
    meta mark ${ownMark} return${exempt}${routerDns ? '' : '\n    meta l4proto { tcp, udp } th dport 53 return'}
    fib daddr type { local, multicast } return
    ip6 daddr { fe80::/10, ff00::/8 } return${length(excluded) ? '\n    ip6 daddr @tun_excluded6 return' : ''}
    meta l4proto { tcp, udp } reject with icmpx no-route
  }
`);
}

// sing-box handles DNS to other destinations. Also cover requests sent
// to the gateway and the router's own loopback resolver.
if (dnsPort && length(lan))
  print(`
  chain dstnat {
    type nat hook prerouting priority dstnat; policy accept;${skipMac}
    iifname @lan fib daddr type local meta l4proto { tcp, udp } th dport 53 redirect to :${dnsPort}
  }
`);

if (routerDns && dnsPort && ownMark)
  print(`
  chain nat_output {
    type nat hook output priority -100; policy accept;
    meta mark ${ownMark} return${exempt}
    ip daddr 127.0.0.0/8 meta l4proto { tcp, udp } th dport 53 redirect to :${dnsPort}
    ip6 daddr ::1 meta l4proto { tcp, udp } th dport 53 redirect to :${dnsPort}
  }
`);

print('}\n');
