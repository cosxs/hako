// Interact with the running service through the core's own gRPC client.
// The request names an endpoint by profile and ID, never by URL or secret.
'use strict';
import { readfile, writefile, popen } from 'fs';
import { cursor } from 'uci';
import { CORE, instance, checked_plan, owns_listener } from './process.uc';
import { array, valid_name, has_service_listener, load_document, profile_file, read_items } from '../config/native.uc';

/** @param {{listen: string, tls: object, listen_port: integer}} api */
function api_url(api) {
  const listen = api.listen;
  const bytes = type(listen) == 'string' ? iptoarr(listen) : null;
  if (!bytes) die('无效的 sing-box API 监听地址');
  let host = arrtoip(bytes);
  if (host == '0.0.0.0') host = '127.0.0.1';
  if (host == '::') host = '::1';
  // Do not send the API secret to an address no longer owned by this router.
  if (host != '::1' && !(length(bytes) == 4 && bytes[0] == 127)) {
    const cmd = popen('ip -j address show 2>/dev/null');
    const data = cmd?.read('all');
    cmd?.close();
    let local = false;
    let interfaces;
    try { interfaces = json(data || '[]'); } catch (e) { die('无法读取本机接口地址'); }
    for (let iface in interfaces)
      for (let address in iface.addr_info ?? [])
        if (address.local == host) local = true;
    if (!local) die('sing-box API 监听地址不是本机地址');
  }
  const scheme = api.tls?.enabled ? 'https' : 'http';
  return scheme + '://' + (length(bytes) == 16 ? '[' + host + ']' : host) + ':' + api.listen_port;
}

// 1.15 prints one block per endpoint. Only expose the selected block.
// A Tailnet name or tag may contain spaces, including Chinese characters.
/**
 * @param {string} output
 * @param {string} tag
 */
function parse_status(output, tag) {
  const result = { key_auth: false };
  for (let block in split(trim(output), '\n\n')) {
    const lines = split(block, '\n');
    if (lines[0] !== tag) continue;
    for (let line in slice(lines, 1)) {
      const field = match(line, /^  (State|Network|Auth|Log in):[ \t]+(.+)$/);
      if (!field) continue;
      if (field[1] == 'State') result.state = field[2];
      if (field[1] == 'Network') result.network = field[2];
      if (field[1] == 'Auth') result.key_auth = field[2] == 'auth key';
      if (field[1] == 'Log in' && match(field[2], /^https?:\/\/[^[:space:]]+$/)) result.auth_url = field[2];
    }
    if (result.state) return result;
  }
  die('内核尚未返回此 Tailscale 端点的状态');
}

/**
 * @param {{action: string, profile: string, id: string}} request
 * @param {string} work
 */
export function tailscale(request, work) {
  const action = request.action, profile = request.profile, id = request.id;
  if (!valid_name(profile)) die('无效的端点标识');
  if (type(id) != 'string' || !match(id, /^[A-Za-z0-9_]{1,64}$/))
    die('无效的端点标识');
  const active = instance();
  if (!active || !active.pid) return { unavailable: 'stopped' };
  if (!(action in [ 'status', 'reauthenticate', 'logout' ])) die('无效的 Tailscale 操作');
  const db = cursor(getenv('HAKO_CONFDIR'), getenv('HAKO_SAVEDIR')) ?? die('settings_invalid');
  if (!db.load('hako') || db.get('hako', 'main', 'profile') !== profile) die('当前配置已变化，请刷新后重试');
  const item = filter(read_items(db, profile, load_document(profile_file(profile))),
    (s) => s.kind == 'endpoint' && s.id == id && s.value.type == 'tailscale')[0];
  if (!item || item.extra.enabled == '0' || !item.value.tag) die('端点不存在或已停用');
  const tag = item.value.tag;
  const running = checked_plan(active.id);
  const ep = filter(array(running.endpoints), (s) => s.type == 'tailscale' && s.tag === tag)[0];
  if (!ep || ep.state_directory !== item.value.state_directory) die('端点尚未生效，请稍后重试');
  const api = filter(array(running.services), (s) => s.type == 'api' && has_service_listener(s))[0];
  if (!api || !owns_listener(active.pid, api.listen_port)) return { unavailable: 'api' };
  if (action == 'reauthenticate' && ep.auth_key) die('使用 auth_key 的端点不支持交互式重新认证');

  // Keep credentials and arbitrary tag text out of shell commands. The
  // caller owns a private temporary directory and removes it on return.
  const secret = api.secret || '';
  if (writefile(work + '/secret', secret) != length(secret) || writefile(work + '/tag', tag) != length(tag))
    die('无法准备本机 API 请求');
  const target = action == 'status' ? '' : ' --endpoint="$(cat ' + work + '/tag)"';
  const command = 'BOX_API_SECRET="$(cat ' + work + '/secret)" exec ' + CORE + ' api tailscale ' +
    action + ' --url ' + api_url(api) + target + ' >' + work + '/out 2>' + work + '/err';
  // reauthenticate watches the login until the browser finishes. Only
  // initiate it here, then let independent status calls follow the login.
  const rc = system(command, action == 'reauthenticate' ? 1600 : 3000);
  // A timeout alone is not acknowledgement. The CLI emits this line
  // only after it receives the actual challenge from the service.
  if (rc == -9 && action == 'reauthenticate' &&
      match(readfile(work + '/out') ?? '', /(^|\n)To authenticate, visit: https?:\/\/[^[:space:]]+(\n|$)/))
    return { pending: true };
  if (rc) {
    const error = readfile(work + '/err') ?? '';
    if (index(error, 'Unauthenticated') >= 0) die('sing-box API 密钥验证失败');
    if (rc == -9) die('sing-box API 请求超时');
    die('无法执行 Tailscale 操作，请检查 sing-box API 和端点状态');
  }
  if (action != 'status') return { result: true };
  return parse_status(readfile(work + '/out') ?? '', tag);
};
