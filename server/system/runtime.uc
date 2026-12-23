'use strict';
import { readfile, access, popen } from 'fs';
import { connect } from 'ubus';
import { cursor } from 'uci';
import { router_users, router_groups, router_services } from './accounts.uc';
import { log_read, events } from './logs.uc';
import { latency, delay } from './latency.uc';
import { clash_api, clash_request, select, outbounds } from '../core/clash.uc';
import { dns_inbound } from '../network/tun.uc';
import { instance, checked_plan, owns_listener } from '../core/process.uc';

const CORE = '/usr/bin/sing-box';
const COMMON = '/usr/share/hako/common.sh';
const CORE_INSTALL = '/usr/share/hako/core-install.sh';
// the leases dnsmasq writes, as OpenWrt sets it up by default
const DHCP_LEASES = '/tmp/dhcp.leases';
// the upstream servers of dnsmasq, those of the WAN
const UPSTREAM_DNS = '/tmp/resolv.conf.d/resolv.conf.auto';
// what the external address is asked of when the WAN has a private one: a
// service in the mainland, which the rules let go out directly
const EXTERNAL_IP_URL = 'https://ip.3322.net';

/** @param {string} cmd */
function command_output(cmd) {
  const proc = popen(cmd);
  if (!proc)
    return null;

  const out = proc.read('all');
  proc.close();

  return out;
}

// the oldest sing-box Hako supports, CORE_MIN_VERSION of common.sh
function core_min_version() {
  return match(readfile(COMMON) ?? '', /\nCORE_MIN_VERSION="([^"]+)"/)?.[1];
}

function core_info() {
  const min_version = core_min_version();

  if (!access(CORE, 'x'))
    return { installed: false, min_version: min_version };

  const out = command_output(`${CORE} version 2>/dev/null`) ?? '';
  const version = match(out, /sing-box version (\S+)/)?.[1];
  const tags = match(out, /Tags: (\S+)/)?.[1];

  return {
    installed: true,
    version: version,
    min_version: min_version,
    supported: !!match(version ?? '', /^[0-9][0-9A-Za-z._+-]*$/) &&
      system(`. ${COMMON}; version_ge '${version}' "$CORE_MIN_VERSION"`) == 0,
    tags: tags ? split(tags, ',') : [],
    // the service of the sing-box package runs or starts at boot
    service_active: system('. /usr/share/hako/common.sh; core_service_active') == 0
  };
}

// seconds since the process started, from /proc/<pid>/stat field 22 (in USER_HZ ticks)
/** @param {integer} pid */
function process_uptime(pid) {
  const proc = readfile(`/proc/${pid}/stat`);
  const uptime = readfile('/proc/uptime');
  if (!proc || !uptime)
    return null;

  const fields = split(substr(proc, rindex(proc, ')') + 2), ' ');
  const started = +fields[19] / 100;

  return int(+split(uptime, ' ')[0] - started);
}

// OpenWrt's advertised upstreams are display data, independent of the
// loopback resolver and of the editable sing-box configuration.
function upstream_dns() {
  const addresses = [];
  for (let line in split(readfile(UPSTREAM_DNS) ?? '', '\n')) {
    const address = match(line, /^[[:space:]]*nameserver[[:space:]]+([^[:space:]#;]+)/)?.[1];
    if (type(address) != 'string' || !address) continue;
    const parts = split(address, '%');
    const bytes = iptoarr(parts[0] ?? '');
    if (!bytes || (length(parts) > 1 && (length(bytes) != 16 || length(parts) != 2 || !length(parts[1])))) continue;
    push(addresses, address);
  }
  return uniq(addresses);
}

/** @param {object|null} config */
function takeover(config) {
  const result = { tun: null, tproxy: null, redirect: null, dns: null, mixed: null };

  for (let inbound in config?.inbounds ?? []) {
    switch (inbound.type) {
    case 'tun':
      if (!result.tun)
        result.tun = inbound.tag ?? inbound.type;

      // sing-box hijacks DNS itself when it sets up the routes
      if (inbound.auto_route && inbound.dns_mode != 'disabled' && !result.dns)
        result.dns = { tag: inbound.tag ?? inbound.type };
      break;

    case 'tproxy':
    case 'redirect':
      if (!result[inbound.type])
        result[inbound.type] = inbound.tag ?? inbound.type;
      break;

    // a proxy port for devices set up by hand, beside the takeover
    case 'mixed':
      if (!result.mixed)
        result.mixed = { tag: inbound.tag ?? inbound.type, port: inbound.listen_port };
      break;

    }
  }

  // the dns inbound comes before the DNS hijack of tun
  const dns = dns_inbound(config);
  if (dns)
    result.dns = { tag: dns.tag, port: dns.port };

  return result;
}

// the interface the default route goes out of, the WAN: its name, protocol,
// device, IPv4 address and gateway; and the addresses of the router itself
function network_state() {
  const ubus = connect();
  const dump = ubus?.call('network.interface', 'dump');
  ubus?.disconnect();

  let wan = null;
  const own = [ '127.0.0.1', '::1' ];

  for (let iface in dump?.interface ?? []) {
    for (let address in [ ...(iface['ipv4-address'] ?? []), ...(iface['ipv6-address'] ?? []) ])
      push(own, address.address);

    if (wan || !iface.up)
      continue;

    for (let route in iface.route ?? [])
      if (route.target == '0.0.0.0' && route.mask == 0) {
        wan = {
          interface: iface.interface,
          proto: iface.proto,
          device: iface.l3_device ?? iface.device,
          address: iface['ipv4-address']?.[0]?.address,
          gateway: route.nexthop != '0.0.0.0' ? route.nexthop : null,
          uptime: iface.uptime
        };
        break;
      }
  }

  return { wan: wan, own: own };
}

/** @param {string|null} address */
function private_ipv4(address) {
  return type(address) == 'string' && match(address, /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.)/) != null;
}

function running_clash_api() {
  const active = instance();
  if (!active || !active.pid) return { error: 'not_running' };
  const config = checked_plan(active.id);
  const api = clash_api(config);
  if (!api) return { config, error: 'no_clash_api' };
  if (!owns_listener(active.pid, api.port)) return { config, error: 'unreachable' };
  return { api, config };
}

/** @param {{args: object}} req */
function status(req) {
  const active = instance();
  const pid = active?.pid;
  const uci = cursor() ?? die('settings_invalid');
  const profile = req.args.running_profile || uci.get('hako', 'main', 'profile') || '';
  const config = active && active.pid ? checked_plan(active.id) : null;
  return {
    profile, profile_title: uci.get('hako', 'profile_' + profile, 'title') || profile,
    uptime: pid ? process_uptime(pid) : null, version: trim(readfile('/usr/share/hako/version') ?? ''),
    core: core_info(), takeover: takeover(config)
  };
}

/** @param {object} req */
function overview(req) {
  const net = network_state();
  const leases = trim(readfile(DHCP_LEASES) ?? '');
  const result = {
    network: net.wan,
    dhcp_devices: length(leases) ? length(split(leases, '\n')) : 0,
    connections: null
  };

  const running = running_clash_api();
  if (running.error)
    return result;

  const resp = clash_request(running.api, 'GET', '/connections');
  if (!resp || resp.status != 200)
    return result;

  // the router's own addresses, and those of the tun it routes through
  const own = {};
  for (let address in net.own)
    own[address] = true;
  for (let inbound in running.config?.inbounds ?? [])
    for (let address in inbound.address ?? [])
      if (type(address) == 'string') own[split(address, '/')[0]] = true;

  const devices = {};
  let router = 0;
  const connections = resp.data?.connections;
  for (let conn in connections ?? []) {
    const source = conn.metadata?.sourceIP;
    if (!source || own[source])
      router++;
    else
      devices[source] = true;
  }

  result.connections = {
    count: type(connections) == 'array' ? length(connections) : 0,
    devices: length(keys(devices)),
    router: router,
    upload_total: resp.data?.uploadTotal ?? 0,
    download_total: resp.data?.downloadTotal ?? 0
  };

  return result;
}

/** @param {object} req */
function external_ip(req) {
  const address = network_state().wan?.address;
  if (type(address) == 'string' && address && !private_ipv4(address))
    return { address, source: 'interface' };

  const out = trim(command_output(`uclient-fetch -q -T 5 -O - ${EXTERNAL_IP_URL} 2>/dev/null`) ?? '');
  return match(out, /^[0-9a-fA-F.:]+$/) ? { address: out, source: 'service' } : { error: 'unreachable' };
}

/** @param {object} req */
function core_latest(req) {
  const out = trim(command_output(`${CORE_INSTALL} latest 2>&1`) ?? '');

  try {
    return json(out);
  }
  catch (e) {
    return { error: out };
  }
}

function wireguard_keypair() {
  const p = popen('/usr/bin/sing-box generate wg-keypair 2>/dev/null', 'r');
  const out = p?.read('all') ?? '';
  const secret = match(out, /PrivateKey: ([A-Za-z0-9+\/]{43}=)/)?.[1];
  const pub = match(out, /PublicKey: ([A-Za-z0-9+\/]{43}=)/)?.[1];
  p?.close();
  if (!secret || !pub) return { error: 'core_missing' };
  return { private_key: secret, public_key: pub };
}

const methods = {
  upstream_dns: () => ({ addresses: upstream_dns() }),
  router_options: () => ({ users: router_users(), groups: router_groups(), services: sort(keys(router_services())) }),
  wireguard_keypair, status, overview, external_ip, events, log_read, core_latest,
  latency: () => latency(network_state().wan, upstream_dns(), running_clash_api()),
  outbounds: () => outbounds(running_clash_api()),
  /** @param {{args: object}} req */
  select: req => select(running_clash_api(), req.args),
  /** @param {{args: object}} req */
  delay: req => delay(running_clash_api(), req.args)
};

/**
 * @param {string} method
 * @param {object} args
 */
export function inspect(method, args) {
  if (!exists(methods, method)) return { error: 'invalid_request' };
  return methods[method]({ args });
};
