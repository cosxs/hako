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

export { clash_api, clash_request };
