// Local Clash API client for core readiness, mode changes and policy queries.
'use strict';

import * as socket from 'socket';

// the clash API of a config, null when it has none
/** @param {object|null} config */
function clash_api(config) {
  const api = config?.experimental?.clash_api;
  const controller = api?.external_controller;
  if (type(controller) != 'string') return null;
  const colon = rindex(controller, ':');
  if (colon == null || colon < 0) return null;
  const host = substr(controller, 0, colon);

  return {
    host: host,
    port: +substr(controller, colon + 1),
    secret: api.secret
  };
}

// a minimal HTTP/1.0 request: its status and JSON body, null when nothing
// listens yet
/**
 * @param {{host: string, port: integer, secret: string}} api
 * @param {string} method
 * @param {string} path
 * @param {string} [body]
 */
function clash_request(api, method, path, body) {
  let host = replace(api.host, /^\[|\]$/g, '');
  if (host in [ '', '0.0.0.0', '::' ])
    host = '127.0.0.1';

  const sock = socket.connect(host, `${api.port}`, null, 3000);
  if (!sock)
    return null;

  let req = `${method} ${path} HTTP/1.0\r\nHost: ${host}\r\n`;
  if (api.secret)
    req += `Authorization: Bearer ${api.secret}\r\n`;
  if (body != null)
    req += `Content-Type: application/json\r\nContent-Length: ${length(body)}\r\n`;

  sock.send(`${req}\r\n${body ?? ''}`);

  let resp = '', chunk;
  while ((chunk = sock.recv(4096)) != null && length(chunk) > 0)
    resp += chunk;

  sock.close();

  const status = +match(resp, /^HTTP\/1\.\d (\d+)/)?.[1];
  const content = substr(resp, index(resp, '\r\n\r\n') + 4);
  try {
    return { status, data: length(content) ? json(content) : null };
  } catch (e) {
    return { status, data: null };
  }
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

/** @param {{api: object, error: string}} running */
function outbounds(running) {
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

/**
 * @param {{api: object, error: string}} running
 * @param {{group: string, outbound: string}} args
 */
function select(running, args) {
  if (running.error)
    return { result: false, error: running.error };

  const group = args?.group, outbound = args?.outbound;
  if (!group || !outbound)
    return { result: false, error: 'invalid arguments' };

  const resp = clash_request(running.api, 'PUT', `/proxies/${escape_path(group)}`,
    sprintf('%J', { name: outbound }));

  return { result: resp?.status == 204 };
}

export { clash_api, clash_request, escape_path, outbounds, select };
