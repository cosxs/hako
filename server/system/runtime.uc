'use strict';
import { readfile, access, popen, stat, open } from 'fs';
import { connect } from 'ubus';
import * as socket from 'socket';
import { cursor } from 'uci';
import { router_users, router_groups, router_services } from './accounts.uc';
import { clash_api, clash_request } from '../core/clash.uc';
import { dns_inbound, tun_route, tun_route_params } from '../network/tun.uc';
import { instance, checked_plan, owns_listener } from '../core/process.uc';

const CORE = '/usr/bin/sing-box';
const COMMON = '/usr/share/hako/common.sh';
const CORE_INSTALL = '/usr/share/hako/core-install.sh';
const DELAY_TIMEOUT = 5000;
const DELAY_TIMEOUT_MAX = 15000;
const LOG_DIR = '/var/log/hako';
const LOG_NAMES = [ 'app', 'core' ];
const LOG_BYTES = 256 * 1024;
// the leases dnsmasq writes, as OpenWrt sets it up by default
const DHCP_LEASES = '/tmp/dhcp.leases';
// the upstream servers of dnsmasq, those of the WAN
const UPSTREAM_DNS = '/tmp/resolv.conf.d/resolv.conf.auto';
// what the external address is asked of when the WAN has a private one: a
// service in the mainland, which the rules let go out directly
const EXTERNAL_IP_URL = 'https://ip.3322.net';
// the latest events of the plugin log
const EVENTS = 20;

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

// the mark of the connections of sing-box itself, which the firewall and the
// routes of the tun leave alone: an explicit route.default_mark or the output
// mark of auto_redirect with a tun
/** @param {object|null} config */
function own_mark(config) {
  if (!config) return null;
  if (config.route?.default_mark > 0)
    return config.route.default_mark;

  const tun = tun_route(config);
  return tun?.auto_redirect ? +tun_route_params(config)[3] : null;
}

/** @param {array} start */
function elapsed_ms(start) {
  const now = clock(true);
  return int((now[0] - start[0]) * 1000 + (now[1] - start[1]) / 1000000);
}

// one A query for www.qq.com straight to a server, marked as sing-box's own
// so neither the firewall nor a tun takes it over: the milliseconds to the
// answer, or null
/**
 * @param {string} server
 * @param {integer|null} mark
 */
function dns_ms(server, mark) {
  const sk = socket.create(socket.AF_INET, socket.SOCK_DGRAM);
  if (!sk)
    return null;

  if (mark)
    sk.setopt(socket.SOL_SOCKET, socket.SO_MARK, mark);
  sk.setopt(socket.SOL_SOCKET, socket.SO_RCVTIMEO, { sec: 2, usec: 0 });

  /** @param {integer} n */
  const u16 = (n) => chr(n >> 8, n & 255);
  let query = u16(0x4861) + u16(0x0100) + u16(1) + u16(0) + u16(0) + u16(0);
  for (let label in [ 'www', 'qq', 'com' ])
    query += chr(length(label)) + label;
  query += chr(0) + u16(1) + u16(1);

  let ms = null;
  if (sk.connect(server, 53)) {
    const start = clock(true);
    if (sk.send(query) && length(sk.recv(512) ?? ''))
      ms = elapsed_ms(start);
  }

  sk.close();
  return ms;
}

// the round trip of one ping, in milliseconds, or null
/** @param {string|null} address */
function ping_ms(address) {
  if (type(address) != 'string' || !match(address, /^[0-9a-fA-F.:]+$/))
    return null;

  const out = command_output(`ping -c 1 -W 2 ${address} 2>/dev/null`) ?? '';
  const time = match(out, /time=([0-9.]+) ?ms/);

  return time ? int(+time[1] + 0.5) : null;
}

// the clash API of the running sing-box, or why it is not available
function instance_pid() {
  return instance()?.pid;
}

function running_config() {
  const active = instance();
  return active && active.pid ? checked_plan(active.id) : null;
}

function running_clash_api() {
  const active = instance();
  if (!active || !active.pid) return { error: 'not_running' };
  const api = clash_api(checked_plan(active.id));
  if (!api) return { error: 'no_clash_api' };
  if (!owns_listener(active.pid, api.port)) return { error: 'unreachable' };
  return { api };
}

/** @param {string|null} value */
function duration_ms(value) {
  const units = { ms: 1, s: 1000, m: 60000 };
  let total = 0, rest = value ?? '';

  if (type(rest) != 'string' || !length(rest))
    return null;

  while (length(rest)) {
    const part = match(rest, /^([0-9]+)(ms|s|m)/);
    if (!part)
      return null;

    total += +part[1] * units[part[2]];
    rest = substr(rest, length(part[0]));
  }

  return total;
}

// percent-encode a path segment, for group and outbound names
/** @param {string} value */
function escape_path(value) {
  let path = '';
  for (let i = 0; i < length(value); i++) {
    const c = substr(value, i, 1);
    path += match(c, /^[A-Za-z0-9._~-]$/) ? c : sprintf('%%%02X', ord(value, i));
  }
  return path;
}

// Policy and activity use the same test URL and timeout. URLTest groups
// use their own URL in sing-box.
/**
 * @param {object} api
 * @param {string} name
 * @param {boolean} group
 */
function request_delay(api, name, group) {
  const uci = cursor() ?? die('settings_invalid');
  const url = uci.get('hako', 'latency', 'url');
  const timeout = min(duration_ms(uci.get('hako', 'latency', 'timeout')) || DELAY_TIMEOUT, DELAY_TIMEOUT_MAX);
  if (url && (type(url) != 'string' || (!group && !match(url, /^https:\/\//))))
    return { status: 400, data: { message: '测速地址必须使用 HTTPS' } };
  let query = `timeout=${timeout}`;
  if (type(url) == 'string' && length(url))
    query += `&url=${escape_path(url)}`;
  return clash_request(api, 'GET', `/${group ? 'group' : 'proxies'}/${escape_path(name)}/delay?${query}`);
}

/** @param {{args: object}} req */
function status(req) {
  const pid = instance_pid();
  const uci = cursor() ?? die('settings_invalid');
  const profile = req.args.running_profile || uci.get('hako', 'main', 'profile') || '';
  const config = pid ? running_config() : null;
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
  for (let inbound in running_config()?.inbounds ?? [])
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
function latency(req) {
  const net = network_state();
  const config = running_config();
  // dns_ms uses an IPv4 socket.
  const server = filter(upstream_dns(), (address) => type(address) == 'string' && index(address, ':') < 0)[0];

  const gateway = net.wan?.gateway;
  const result = {
    gateway: type(gateway) == 'string' && gateway ? { address: gateway, ms: ping_ms(gateway) } : null,
    dns: server ? { server: server, ms: dns_ms(server, instance_pid() ? own_mark(config) : null) } : null,
    proxy: null
  };

  const running = running_clash_api();
  if (running.error)
    return result;

  // the default outbound, followed through the groups to the node it uses
  const proxies = clash_request(running.api, 'GET', '/proxies')?.data?.proxies ?? {};
  let name = config?.route?.final;
  for (let hops = 0; name && proxies[name]?.now && hops < 10; hops++)
    name = proxies[name].now;
  if (!name || !proxies[name])
    return result;

  const resp = request_delay(running.api, name, false);
  result.proxy = { name: name, type: lc(proxies[name].type ?? ''), ms: resp && resp.status == 200 ? resp.data?.delay : null };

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

/** @param {{args: object}} req */
function log_read(req) {
  const name = req.args?.name;
  if (!(name in LOG_NAMES))
    return { error: 'invalid log' };

  const path = `${LOG_DIR}/${name}.log`;
  const size = stat(path)?.size ?? 0;

  // a log smaller than the offset was rotated or emptied: start over
  let offset = max(0, +(req.args?.offset ?? 0));
  if (offset > size)
    offset = 0;

  const start = (size - offset > LOG_BYTES) ? size - LOG_BYTES : offset;
  let content = '';

  if (size > start) {
    const file = open(path);
    if (file) {
      file.seek(start);
      content = file.read(LOG_BYTES) ?? '';
      file.close();
    }

    // skip the partial first line when starting mid-file
    if (start > offset)
      content = substr(content, index(content, '\n') + 1);
  }

  return { content: content, size: size };
}

/** @param {object} req */
function events(req) {
  const text = log_read({ args: { name: 'app' } }).content;
  const content = type(text) == 'string' ? trim(text) : '';
  const lines = length(content) ? split(content, '\n') : [];

  return { events: reverse(slice(lines, -EVENTS)) };
}

/** @param {object} req */
function outbounds(req) {
  const running = running_clash_api();
  if (running.error)
    return { available: false, reason: running.error };

  const resp = clash_request(running.api, 'GET', '/proxies');
  if (!resp || resp.status != 200)
    return { available: false, reason: 'unreachable' };

  const names = [], groups = {}, delays = {}, measuredAt = {};

  for (let name, proxy in resp.data?.proxies ?? {}) {
    // GLOBAL is added by the clash API itself
    if (name == 'GLOBAL')
      continue;

    const latest = proxy.history?.[-1];

    push(names, name);

    if (latest?.delay > 0) {
      delays[name] = latest.delay;
      if (latest.time) measuredAt[name] = latest.time;
    }

    if (type(proxy.all) == 'array')
      groups[name] = { type: lc(proxy.type), now: proxy.now, all: proxy.all };
  }

  return { available: true, names: names, groups: groups, delays: delays, measuredAt: measuredAt };
}

/** @param {{args: object}} req */
function select(req) {
  const running = running_clash_api();
  if (running.error)
    return { result: false, error: running.error };

  const group = req.args?.group, outbound = req.args?.outbound;
  if (!group || !outbound)
    return { result: false, error: 'invalid arguments' };

  const resp = clash_request(running.api, 'PUT', `/proxies/${escape_path(group)}`,
    sprintf('%J', { name: outbound }));

  return { result: resp?.status == 204 };
}

/** @param {{args: object}} req */
function delay(req) {
  const running = running_clash_api();
  if (running.error)
    return { result: false, error: running.error };

  const group = req.args?.group, node = req.args?.node;
  const name = group ?? node;
  if (type(name) != 'string' || !length(name) || (group != null && node != null))
    return { result: false, error: 'invalid arguments' };

  const resp = request_delay(running.api, name, group != null);
  if (node && resp?.status in [ 503, 504 ])
    return { result: true, delays: {} };
  if (!resp || resp.status != 200)
    return { result: false, error: resp?.data?.message ?? 'unreachable' };

  const delays = node ? {} : (resp.data ?? {});
  if (node && resp.data?.delay > 0)
    delays[node] = resp.data.delay;
  return { result: true, delays: delays };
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
  wireguard_keypair, status, overview, latency, external_ip, events, log_read, outbounds, select, delay, core_latest };

/**
 * @param {string} method
 * @param {object} args
 */
export function inspect(method, args) {
  if (!exists(methods, method)) return { error: 'invalid_request' };
  return methods[method]({ args });
};
