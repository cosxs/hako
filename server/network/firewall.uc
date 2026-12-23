// LAN discovery is supplied by the caller.
'use strict';
import { dns_inbound, tun_route, tun_mac_filter, tun_route_params } from './tun.uc';
import { router_users, router_groups, router_services, bypass_ids } from '../system/accounts.uc';

/**
 * @param {string|array|integer|null} value
 * @returns {array}
 */
function list(value) {
  if (type(value) == 'array')
    return value;

  return (value != null && value != '') ? [ value ] : [];
}

/**
 * @param {object} running
 * @param {{proxy: string, dns: string, bypass_user: array, bypass_group: array, bypass_service: array}} router
 * @param {function} select_lan
 * @param {string} table
 * @param {object} service_ids
 */
export function firewall_plan(running, router, select_lan, table, service_ids) {
  if (table != 'hako') die('invalid_table');
  let script = '';
  /** @param {string} text */
  function emit(text) { script += text; }
  const tun = tun_route(running);
  if (!tun) return '';
  const dnsPort = dns_inbound(running)?.port;
  /** @param {string} address */
  const isV6 = (address) => type(address) == 'string' && index(address, ':') >= 0;
  const included = list(tun.include_interface);
  const excluded = list(tun.exclude_interface);
  const lan = list(select_lan(included, excluded));
  const allowRouter = (!length(included) || 'lo' in included) && !('lo' in excluded);
  const ownMark = tun.auto_redirect ? tun_route_params(running)[3] : null;
  if (ownMark && (type(ownMark) != 'string' || !match(ownMark, /^0x[0-9a-fA-F]{1,8}$/))) die('invalid_mark');
  const routerProxy = allowRouter && router.proxy != '0';
  const routerDns = allowRouter && router.dns != '0';
  const uids = bypass_ids(router.bypass_user, router_users());
  const gids = bypass_ids(router.bypass_group, router_groups());
  const services = service_ids ?? (router.bypass_service ? router_services() : {});

  // Only use numeric IDs and service names verified against the cgroup tree.
  // The inode also changes the rendered rules when procd recreates a service.
  /** @param {string} action */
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

  /** @param {array} values */
  function elements(values) {
    return length(values) ? `elements = { ${join(', ', values)} }` : '';
  }

  emit(`table inet ${table} {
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
    emit(`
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
      emit(`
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
    const excludedV6 = filter(list(tun.route_exclude_address), isV6);
    for (let subnet in excludedV6) {
      if (type(subnet) != 'string') die('invalid_ipv6_prefix');
      const parts = split(subnet, '/');
      if (length(parts) > 2 || length(iptoarr(parts[0] ?? '')) != 16 ||
          (length(parts) == 2 && (!match(parts[1] ?? '', /^[0-9]+$/) || +parts[1] > 128)))
        die('invalid_ipv6_prefix');
    }
    if (length(excludedV6))
      emit(`
  set tun_excluded6 {
    type ipv6_addr
    flags interval
    auto-merge
    ${elements(excludedV6)}
  }
`);

    if (length(lan))
      emit(`
  chain forward_ipv6 {
    type filter hook forward priority filter; policy accept;
    iifname != @lan return${skipMac}
    meta nfproto ipv6 meta l4proto { tcp, udp }${length(excludedV6) ? ' ip6 daddr != @tun_excluded6' : ''} reject with icmpx no-route
  }
`);

    if (ownMark && routerProxy)
      emit(`
  chain output_ipv6 {
    type filter hook output priority filter; policy accept;
    meta nfproto != ipv6 return
    meta mark ${ownMark} return${exempt}${routerDns ? '' : '\n    meta l4proto { tcp, udp } th dport 53 return'}
    fib daddr type { local, multicast } return
    ip6 daddr { fe80::/10, ff00::/8 } return${length(excludedV6) ? '\n    ip6 daddr @tun_excluded6 return' : ''}
    meta l4proto { tcp, udp } reject with icmpx no-route
  }
`);
  }

  // sing-box handles DNS to other destinations. Also cover requests sent
  // to the gateway and the router's own loopback resolver.
  if (dnsPort && length(lan))
    emit(`
  chain dstnat {
    type nat hook prerouting priority dstnat; policy accept;${skipMac}
    iifname @lan fib daddr type local meta l4proto { tcp, udp } th dport 53 redirect to :${dnsPort}
  }
`);

  if (routerDns && dnsPort && ownMark)
    emit(`
  chain nat_output {
    type nat hook output priority -100; policy accept;
    meta mark ${ownMark} return${exempt}
    ip daddr 127.0.0.0/8 meta l4proto { tcp, udp } th dport 53 redirect to :${dnsPort}
    ip6 daddr ::1 meta l4proto { tcp, udp } th dport 53 redirect to :${dnsPort}
  }
`);

  emit('}\n');
  return script;
};
