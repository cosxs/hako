'use strict';
import * as socket from 'socket';
import { popen } from 'fs';
import { cursor } from 'uci';
import { clash_request, escape_path } from '../core/clash.uc';
import { tun_route, tun_route_params } from '../network/tun.uc';

const DELAY_TIMEOUT = 5000;
const DELAY_TIMEOUT_MAX = 15000;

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

  const proc = popen(`ping -c 1 -W 2 ${address} 2>/dev/null`);
  if (!proc) return null;
  const out = proc.read('all') ?? '';
  proc.close();
  const time = match(out, /time=([0-9.]+) ?ms/);

  return time ? int(+time[1] + 0.5) : null;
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

/**
 * @param {{gateway: string}|null} wan
 * @param {array} servers
 * @param {{config: object, api: object, error: string}} running
 */
function latency(wan, servers, running) {
  const config = running.config;
  // dns_ms uses an IPv4 socket.
  const server = filter(servers, (address) => type(address) == 'string' && index(address, ':') < 0)[0];

  const gateway = wan?.gateway;
  const result = {
    gateway: type(gateway) == 'string' && gateway ? { address: gateway, ms: ping_ms(gateway) } : null,
    dns: server ? { server: server, ms: dns_ms(server, own_mark(config)) } : null,
    proxy: null
  };

  if (running.error)
    return result;

  // the default outbound, followed through the groups to the node it uses
  const proxies = clash_request(running.api, 'GET', '/proxies')?.data?.proxies ?? {};
  const final = config?.route?.final;
  let name = final;
  if (type(final) == 'object') {
    name = final.tag;
    if (final.exit_node) name += '[exit_node=' + final.exit_node + ']';
    if (final.peer) {
      const endpoints = config.endpoints;
      const endpoint = type(endpoints) == 'array' ? filter(endpoints, e => e.tag == final.tag)[0] : null;
      if (endpoint?.peers?.[0]?.tag != final.peer) name += '[peer=' + final.peer + ']';
    }
  }
  for (let hops = 0; name && proxies[name]?.now && hops < 10; hops++)
    name = proxies[name].now;
  if (!name || !proxies[name])
    return result;

  const resp = request_delay(running.api, name, false);
  result.proxy = { name: name, type: lc(proxies[name].type ?? ''), ms: resp && resp.status == 200 ? resp.data?.delay : null };

  return result;
}

/**
 * @param {{api: object, error: string}} running
 * @param {{group: string, node: string}} args
 */
function delay(running, args) {
  if (running.error)
    return { result: false, error: running.error };

  const group = args?.group, node = args?.node;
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

export { latency, delay };
