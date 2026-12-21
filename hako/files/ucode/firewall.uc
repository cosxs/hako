#!/usr/bin/ucode
// Print the nftables rules Hako sets up around sing-box. Gateway DNS from
// managed interfaces and the router's own loopback queries go to the DNS
// inbound when enabled. dnsmasq is left as it is, the
// resolver the local DNS server of sing-box asks. With the tproxy
// inbound, LAN traffic and the router's own traffic go to it, and bypassed
// destinations never reach sing-box; sing-box sets up its own rules for the
// tun inbound. IPv6 is taken over the same way with firewall.ipv6, or by a
// tun with an IPv6 address; otherwise IPv6 connections are refused, so
// clients fall back to IPv4 instead of going out past sing-box.
//
// Usage: firewall.uc <running config> | firewall.uc --watch-services
// Ports and the mark of sing-box's own connections come from the config
// sing-box runs, so the rules always match it; interfaces, bypassed
// addresses and the routing marks come from UCI. Rule sets are matched by
// sing-box itself, as its routes and DNS rules use them.

'use strict';

import { cursor } from 'uci';
import { connect } from 'ubus';
import { readfile } from 'fs';
import { DEVICE } from 'hako.profile';
import { tun_route, tun_mac_filter, tun_route_params, router_users, router_groups, router_services, bypass_ids } from 'hako.config';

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

// "+" also reads hexadecimal marks such as 0x6f62
function mark(name) {
  const value = +(uci.get(DEVICE, 'firewall', name) ?? '');
  return (value > 0) ? sprintf('0x%x', value) : null;
}

let running = null;
try {
  running = json(readfile(RUN_CONFIG) ?? '');
}
catch (e) {}

// the listen port of an inbound in the running config: the one with the
// given tag, or else the first of the type
function port(inboundType, preferredTag) {
  const candidates = filter(running?.inbounds ?? [], (inbound) => inbound.type == inboundType && inbound.listen_port > 0);
  const preferred = filter(candidates, (inbound) => inbound.tag == preferredTag);

  return (preferred[0] ?? candidates[0])?.listen_port;
}

// Translate netifd network names to Linux device names. An explicit TUN
// include list may also select trusted devices outside firewall.interface
// (e.g. WireGuard in the LAN zone). Never expand it to WAN or unknown devices.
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
    if (length(include) && (match(item.interface, /^wan/i) || length(filter(item.route ?? [], (r) => r.mask == 0))))
      push(uplinks, device);
  }
  function resolve(name) {
    return byName[name] || uci.get('network', name, 'device');
  }

  const trusted = map(list(uci.get(DEVICE, 'firewall', 'interface')), resolve);
  if (length(include) && uci.load('firewall')) {
    uci.foreach('firewall', 'zone', (zone) => {
      const wan = match(zone.name ?? '', /^wan/i);
      if (!wan && zone.name != 'lan' && uc(zone.input ?? '') != 'ACCEPT')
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
    !(device in exclude) && (!length(include) || (device in include && !(device in uplinks))));
}

const fwmark = mark('mark');
const outputMark = (running?.route?.default_mark > 0) ? sprintf('0x%x', running.route.default_mark) : null;
const tproxyPort = port('tproxy');
const dnsPort = port('direct', 'dns-in');

if (!tproxyPort && !dnsPort) {
  warn('hako: firewall needs a tproxy or dns inbound in the running config\n');
  exit(1);
}

if (tproxyPort && (!fwmark || !outputMark)) {
  warn('hako: tproxy needs firewall.mark, and route.default_mark in the running config\n');
  exit(1);
}

const ipv6 = uci.get(DEVICE, 'firewall', 'ipv6') == '1';

const bypass = list(uci.get(DEVICE, 'firewall', 'bypass_address'));
const bypass6 = list(uci.get(DEVICE, 'firewall', 'bypass_address6'));

const isV6 = (address) => index(address, ':') >= 0;

// the tun inbound, and the mark of sing-box's own connections: tproxy has
// the default mark of the running config, a tun marks them with
// auto_redirect only; without it, they cannot be told apart from the
// router's own
const tun = tproxyPort ? null : tun_route(running);
// Use the running inbound, even if an invalid draft was rejected on reload.
const included = list(tun?.include_interface);
const excluded = list(tun?.exclude_interface);
const lan = devices(included, excluded);
const allowRouter = (!length(included) || 'lo' in included) && !('lo' in excluded);
const ownMark = tproxyPort ? outputMark : (tun?.auto_redirect ? tun_route_params(running)[3] : null);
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

// IPv6 not taken over: by tproxy without firewall.ipv6, or by a tun without
// an IPv6 address, as sing-box routes IPv6 only then. The addresses bypassed
// are those of the one in use
const refuseIpv6 = tproxyPort ? !ipv6 : (tun != null && !length(filter(list(tun.address), isV6)));
const refuseBypass6 = tproxyPort ? bypass6 : filter(list(tun?.route_exclude_address), isV6);

function elements(values) {
  return length(values) ? `elements = { ${join(', ', values)} }` : '';
}

// destinations that stay with the system: replies, the router itself,
// broadcast and multicast, bypassed addresses; DNS is handled by dstnat
const SKIP = `
    ct direction reply return${ipv6 ? '' : `
    meta nfproto != ipv4 return`}
    meta l4proto { tcp, udp } th dport 53 return
    fib daddr type { local, broadcast, multicast } return
    ip daddr @bypass return${ipv6 ? `
    ip6 daddr @bypass6 return` : ''}`;

// connections marked in output come back on lo, LAN connections come in on
// the LAN: both go to the tproxy inbound, for IPv6 as well with ipv6
const TPROXY_LO = `
    iifname "lo" meta mark ${fwmark} meta nfproto ipv4 meta l4proto { tcp, udp } tproxy ip to :${tproxyPort} accept${ipv6 ? `
    iifname "lo" meta mark ${fwmark} meta nfproto ipv6 meta l4proto { tcp, udp } tproxy ip6 to :${tproxyPort} accept` : ''}`;

const TPROXY_LAN = `
    meta nfproto ipv4 meta l4proto { tcp, udp } meta mark set ${fwmark} tproxy ip to :${tproxyPort} accept${ipv6 ? `
    meta nfproto ipv6 meta l4proto { tcp, udp } meta mark set ${fwmark} tproxy ip6 to :${tproxyPort} accept` : ''}`;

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
if (allowRouter && tun?.auto_redirect && ownMark) {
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

if (tproxyPort)
  print(`
  set bypass {
    type ipv4_addr
    flags interval
    auto-merge
    ${elements(bypass)}
  }

  set bypass6 {
    type ipv6_addr
    flags interval
    auto-merge
    ${elements(bypass6)}
  }

  chain prerouting {
    type filter hook prerouting priority mangle; policy accept;${routerProxy ? TPROXY_LO : ''}
    iifname != @lan return${SKIP}${TPROXY_LAN}
  }
`);

if (tproxyPort && routerProxy)
  print(`
  chain output {
    type route hook output priority mangle; policy accept;
    meta mark ${outputMark} return${exempt}${SKIP}
    meta l4proto { tcp, udp } meta mark set ${fwmark}
  }
`);

// IPv6 not taken over: IPv6 connections from the LAN and the router are
// refused, so they fall back to IPv4, which is, instead of going out
// directly. Left alone are the bypassed addresses, link-local and multicast
// ones (DHCPv6 and the like), sing-box and the router bypass list.
// Local connections are refused only when we can identify sing-box traffic.
if (refuseIpv6) {
  if (!tproxyPort)
    print(`
  set bypass6 {
    type ipv6_addr
    flags interval
    auto-merge
    ${elements(refuseBypass6)}
  }
`);

  if (length(lan))
    print(`
  chain forward_ipv6 {
    type filter hook forward priority filter; policy accept;
    iifname != @lan return${skipMac}
    meta nfproto ipv6 meta l4proto { tcp, udp } ip6 daddr != @bypass6 reject with icmpx no-route
  }
`);

  if (ownMark && routerProxy)
    print(`
  chain output_ipv6 {
    type filter hook output priority filter; policy accept;
    meta nfproto != ipv6 return
    meta mark ${ownMark} return${exempt}${routerDns ? '' : '\n    meta l4proto { tcp, udp } th dport 53 return'}
    fib daddr type { local, multicast } return
    ip6 daddr { fe80::/10, ff00::/8 } return
    ip6 daddr @bypass6 return
    meta l4proto { tcp, udp } reject with icmpx no-route
  }
`);
}

// DNS from the LAN goes to the dns inbound: with tproxy all of it, with tun
// what is sent to the router itself, as the tun hijacks the rest
if (dnsPort && length(lan))
  print(`
  chain dstnat {
    type nat hook prerouting priority dstnat; policy accept;${skipMac}
    iifname @lan ${tproxyPort ? '' : 'fib daddr type local '}meta l4proto { tcp, udp } th dport 53 redirect to :${dnsPort}
  }
`);

// the router's own queries go to the dns inbound as well, as the system DNS
// of a device points at the proxy: those to dnsmasq on loopback, and with
// tproxy those to any other server, which a tun hijacks itself. Left out are
// the queries of sing-box, which carry the mark of its own connections, and
// the router bypass list, including the upstream resolver by default.
// Without a mark for sing-box, the router's own queries stay with dnsmasq.

if (routerDns && dnsPort && ownMark)
  print(`
  chain nat_output {
    type nat hook output priority -100; policy accept;
    meta mark ${ownMark} return${exempt}${tproxyPort ? `
    meta l4proto { tcp, udp } th dport 53 redirect to :${dnsPort}` : `
    ip daddr 127.0.0.0/8 meta l4proto { tcp, udp } th dport 53 redirect to :${dnsPort}
    ip6 daddr ::1 meta l4proto { tcp, udp } th dport 53 redirect to :${dnsPort}`}
  }
`);

// redirected to loopback, the queries tproxy takes to other servers keep
// their source address, such as the WAN address; sing-box listens on all
// addresses and answers from that one, which does not match the redirect, so
// they are sent from loopback
if (routerDns && dnsPort && tproxyPort)
  print(`
  chain nat_postrouting {
    type nat hook postrouting priority srcnat; policy accept;
    oifname "lo" ct status dnat meta l4proto { tcp, udp } th dport ${dnsPort} ip saddr != 127.0.0.0/8 snat ip to 127.0.0.1
    oifname "lo" ct status dnat meta l4proto { tcp, udp } th dport ${dnsPort} ip6 saddr != ::1 snat ip6 to ::1
  }
`);

print('}\n');
