// Native editor. Every edit identifies an item in a versioned snapshot.
// manage.uc holds the write lock and commits all affected documents together.
'use strict';
import { lsdir } from 'fs';
import { PROFILES, profile_file, read_items, save_extras, assemble, array, fingerprint, GROUPS, MEMBER_KEYS, SUBSCRIPTION_KEYS, group_extra, extension_keys,
  template_items, load_document, TEMPLATES, has_api_listener, tailscale_directory, cached_endpoints, match_endpoints } from 'hako.native';

const DEVICE = [ 'log', 'service', 'cache_file', 'clash_api' ];
const PROFILE = [ 'dns', 'dns_server', 'dns_rule', 'ntp', 'http_client', 'outbound', 'endpoint', 'route', 'route_rule', 'rule_set' ];
const SINGLE = [ 'log', 'cache_file', 'clash_api', 'dns', 'ntp', 'route' ];
const RULES = [ 'dns_rule', 'route_rule' ];
const ENDPOINTS = [ 'wireguard', 'tailscale' ];
const CONFIG_DNS = [ 'local', 'tailscale' ];
const UCI_KEYS = {
  logs: [ 'auto_clean', 'retention_days' ],
  latency: [ 'url', 'timeout' ],
  router: [ 'proxy', 'dns', 'bypass_user', 'bypass_group', 'bypass_service' ]
};

// Hako-specific settings have their own small, allowlisted UCI interface.
function settings(uci) {
  const result = {};
  for (let id, fields in UCI_KEYS) {
    const s = uci.get_all('hako', id) ?? {};
    result[id] = {};
    for (let key in fields)
      if (s[key] != null) result[id][key] = s[key];
  }
  return result;
}

function change_settings(uci, changes) {
  if (type(changes) != 'object') die('设备设置格式错误');
  for (let id, values in changes) {
    if (!exists(UCI_KEYS, id) || type(values) != 'object') die('此设置不可修改');
    if (!uci.get('hako', id)) uci.set('hako', id, 'hako');
    for (let key, value in values) {
      if (!(key in UCI_KEYS[id]) || !(type(value) in [ 'string', 'array' ])) die('无效的设置项');
      for (let v in array(value))
        if (type(v) != 'string' || match(v, /[\r\n]/)) die('无效的设置值');
      if (id == 'latency' && key == 'url' && (type(value) != 'string' ||
          (length(value) && !match(value, /^https:\/\/[^[:space:]\/?#]+[^[:space:]]*$/))))
        die('测速地址必须使用 HTTPS');
      if (!length(value)) uci.delete('hako', id, key);
      else if (!uci.set('hako', id, key, value)) die('无法保存设备设置');
    }
  }
}

function check_id(id) {
  if (type(id) != 'string' || !match(id, /^[A-Za-z0-9_]{1,64}$/)) die('配置标识无效');
}

function is_fakeip_server(item) {
  return item.kind == 'dns_server' && item.value.type == 'fakeip';
}

function check_dns_servers(previous, source) {
  const servers = filter(source, (s) => s.kind == 'dns_server');
  const tags = {};
  for (let s in servers) {
    const tag = s.value.tag;
    if (!tag) continue;
    if (exists(tags, tag)) die('重复的 DNS 服务器标签：' + tag);
    tags[tag] = s;
  }
  function check_rule(rule, tag, dns) {
    if (dns && tag in array(rule.preferred_by))
      die('请先修改 DNS 规则中引用 ' + tag + ' 的 preferred_by');
    for (let key in [ 'dns_server_address', 'dns_search_domain' ])
      if (type(rule[key]) == 'object' && exists(rule[key], tag))
        die('请先修改' + (dns ? ' DNS 规则' : '路由规则') + '中引用 ' + tag + ' 的 ' + key);
    for (let child in rule.rules ?? []) check_rule(child, tag, dns);
  }
  const pools = filter(servers, is_fakeip_server);
  if (length(pools) > 1) die('只能配置一个 FakeIP 服务器');
  for (let old in previous) {
    if (old.kind != 'dns_server') continue;
    if (is_fakeip_server(old)) {
      if (!length(pools) || old.extra.enabled !== pools[0].extra.enabled)
        die('内置 FakeIP 服务器不能删除或停用');
    } else if (old.value.type in CONFIG_DNS) {
      const next = tags[old.value.tag] ?? filter(servers, (s) => s.id == old.id)[0];
      if (!next || next.value.type in CONFIG_DNS) continue;
      for (let row in source)
        if (row.kind in RULES) check_rule(row.value, old.value.tag, row.kind == 'dns_rule');
    }
  }
}

// Child arrays are addressed independently. They must never be overwritten
// by saving the DNS or route settings card.
function item_view(item) {
  const value = { ...item.value };
  if (item.kind == 'route' || item.kind == 'dns') {
    delete value.rules;
    if (item.kind == 'route') delete value.rule_set;
    else delete value.servers;
  }
  const extra = { ...item.extra, enabled: item.extra.enabled != '0' };
  if (is_fakeip_server(item)) extra.builtin = 'fakeip';
  if (extra.hidden != null) extra.hidden = extra.hidden == '1';
  return { kind: item.kind, id: item.id, value, extra };
}

function snapshot(name, source, local) {
  const items = map([ ...source, ...filter(local, (i) => i.kind in DEVICE) ], item_view);
  // The last successful check is display state, not part of an edit.
  const editable = map(items, (item) => {
    if (item.extra.last_update == null) return item;
    const extra = { ...item.extra };
    delete extra.last_update;
    return { ...item, extra };
  });
  return { name, items, revision: fingerprint(sprintf('%J', [ name, editable ])) };
}

function inbound_snapshot(name, local) {
  const items = map(filter(local, (i) => i.kind == 'inbound'), item_view);
  return { items, revision: fingerprint(sprintf('%J', [ name, items ])) };
}

function template_rules(kind, current) {
  const doc = load_document(TEMPLATES + '/default.json');
  // Resolve by protected ID, never by a case-insensitive tag comparison.
  // A profile can have both the old built-in Direct and an unrelated DIRECT.
  if (kind == 'route_rule') {
    const direct = filter(current, (item) => item.kind == 'outbound' && item.id == 'direct' && item.value.type == 'direct')[0];
    if (direct?.value.tag && direct.value.tag != 'DIRECT')
      for (let rule in doc.route.rules)
        if (rule.outbound == 'DIRECT') rule.outbound = direct.value.tag;
  }
  const rules = filter(template_items(doc, false), (item) => item.kind == kind);
  if (kind == 'dns_rule') {
    const pools = filter(current, (s) => is_fakeip_server(s) && s.extra.enabled != '0' && s.value.tag);
    if (length(pools) != 1) die('恢复默认 DNS 规则需要一个已启用且有标签的 FakeIP 服务器');
    const target = filter(rules, (r) => r.extra.builtin == 'fakeip');
    if (length(target) != 1) die('默认模板的 FakeIP 规则缺失');
    target[0].value.server = pools[0].value.tag;
  }
  if (kind == 'route_rule') {
    const markers = map(filter(rules, (item) => !!item.extra.builtin), (item) => item.extra.builtin);
    if (join(',', markers) != 'sniff,hijack_dns,mode_direct,mode_global')
      die('默认模板的内置路由规则缺失或顺序错误');
  }
  return rules;
}

function validate_users(users) {
  if (type(users) != 'array') die('用户列表格式错误');
  const seen = {};
  for (let user in users) {
    if (type(user) != 'object' || type(user.username) != 'string' || !length(trim(user.username)) ||
        type(user.password) != 'string' || !length(user.password))
      die('请填写完整的用户名和密码');
    if (exists(seen, user.username)) die('用户名重复');
    seen[user.username] = true;
  }
}

// Only top-level keys are patched. Nested options and lists are native values.
function patch_native(kind, value, patch, unset) {
  if (type(patch) != 'object' || type(unset) != 'array') die('配置修改格式错误');
  for (let key in [ ...keys(patch), ...unset ]) {
    if (type(key) != 'string' || !match(key, /^[a-z][a-z0-9_]*$/) ||
        key in extension_keys(kind) || (kind == 'outbound' && key in [ 'members', 'subscription' ]) ||
        (key == 'enabled' && !(kind in [ 'ntp', 'cache_file' ])) ||
        (kind == 'dns' && key in [ 'rules', 'servers' ]) ||
        (kind == 'route' && key in [ 'rules', 'rule_set' ]))
      die('无效的原生配置字段');
  }
  const next = { ...value, ...patch };
  for (let key in unset) {
    if (exists(patch, key)) die('不能同时修改和删除同一字段');
    delete next[key];
  }
  return next;
}

function patch_group_options(item, key, changes) {
  if (type(changes) != 'object') die('策略组扩展信息格式错误');
  const subscription = key == 'subscription';
  const allowed = subscription ? [ 'enabled', ...SUBSCRIPTION_KEYS ] : MEMBER_KEYS;
  const next = { ...item.extra[key] };
  for (let field, v in changes) {
    if (!(field in allowed)) die('无效的策略组扩展字段');
    if (field in [ 'enabled', 'include_all_proxies' ]) {
      if (type(v) != 'bool') die('开关值必须为布尔值');
    } else {
      if (type(v) != (field == 'include_other_group' ? 'array' : 'string')) die('扩展字段类型无效');
      for (let s in array(v))
        if (type(s) != 'string' || match(s, /[\r\n]/)) die('扩展字段不允许换行');
    }
    next[field] = v;
  }
  item.extra[key] = next;
}

function patch_extra(item, changes) {
  if (changes == null) return;
  if (type(changes) != 'object') die('扩展信息格式错误');
  const group = item.kind == 'outbound' && item.value.type in GROUPS;
  for (let key, v in changes) {
    if (group && key in [ 'members', 'subscription' ]) {
      patch_group_options(item, key, v);
      continue;
    }
    if (!(key in extension_keys(item.kind)) || !(key == 'enabled' || (group && key == 'hidden')))
      die('无效的扩展字段');
    if (type(v) != 'bool') die('开关值必须为布尔值');
    if (v == (key == 'enabled')) delete item.extra[key];
    else item.extra[key] = v ? '1' : '0';
  }
}

// For a filtered table, fill only the slots belonging to the sorted items.
function reorder(items, ids, selected) {
  const rows = filter(items, selected);
  if (type(ids) != 'array' || length(ids) != length(rows) || length(uniq(ids)) != length(ids))
    die('列表已变化，请刷新');
  const byId = {};
  for (let row in rows) byId[row.id] = row;
  for (let id in ids)
    if (type(id) != 'string' || !exists(byId, id)) die('列表已变化，请刷新');
  let n = 0;
  return map(items, (item) => selected(item) ? byId[ids[n++]] : item);
}

function referenced_inbound(rule, tags) {
  for (let tag in array(rule.inbound))
    if (tag in tags) return tag;
  for (let child in rule.rules ?? []) {
    const found = referenced_inbound(child, tags);
    if (found) return found;
  }
}

// Both the delete dialog and the commit path use the same reference scan.
// Only listener detours refer to inbounds. Dial detours name outbounds.
function inbound_users(uci, site, tags, added) {
  const users = [];
  if (!length(tags) && !length(added)) return users;
  for (let listener in [ ...(site.inbounds ?? []), ...(site.services ?? []) ]) {
    if (!(listener.detour in tags)) continue;
    const title = listener.type == 'api' ? 'sing-box API' : '入站 ' + (listener.tag || listener.type);
    push(users, title + ' 的 detour 引用了 ' + listener.detour);
  }
  const files = lsdir(PROFILES);
  if (!files) die('无法读取配置列表');
  for (let file in sort(files)) {
    const owner = match(file, /^([a-z0-9_]{1,32})\.json$/)?.[1];
    if (!owner) continue;
    const doc = load_document(profile_file(owner));
    const title = uci.get('hako', 'profile_' + owner, 'title') || owner;
    if (length(added)) {
      const cached = cached_endpoints(owner, read_items(uci, owner, doc));
      for (let ep in [ ...(doc.endpoints ?? []), ...cached ])
        if (ep.tag in added) push(users, '配置「' + title + '」的端点已使用入站标签 ' + ep.tag);
    }
    if (!length(tags)) continue;
    for (let kind in [ 'dns', 'route' ]) {
      let index = 0;
      for (let rule in doc[kind]?.rules ?? []) {
        index++;
        const tag = referenced_inbound(rule, tags);
        if (tag) push(users, '配置「' + title + '」的' + (kind == 'dns' ? ' DNS 规则' : '路由规则') +
          ' #' + index + ' 引用了 ' + tag);
      }
    }
  }
  return users;
}

function custom_inbound(item) {
  return item?.kind == 'inbound' && item.value.type in [ 'mixed', 'tproxy' ] &&
    item.extra.hidden != '1' && !item.extra.builtin;
}

function builtin_tun(item) {
  return item?.kind == 'inbound' && item.id == 'tun' && item.value.type == 'tun' && item.extra.hidden != '1';
}

// Disabled listeners are excluded from sing-box check. Reject malformed
// patches at the boundary without normalizing untouched imported options.
function validate_inbound(item, next, patch, unset) {
  if (next.type !== item.value.type) die('不允许修改入站类型');
  const tun = next.type == 'tun';
  if (tun) {
    if (next.tag !== item.value.tag) die('内置 TUN 不允许修改标签');
    if ('address' in unset || (exists(patch, 'address') && !length(next.address))) die('请至少填写一个 TUN 地址');
    if (exists(patch, 'mtu') && (type(next.mtu) != 'int' || next.mtu < 1280 || next.mtu > 65535))
      die('MTU 范围为 1280–65535');
    for (let key in [ 'interface', 'mac_address' ]) {
      if (length(next['include_' + key]) && length(next['exclude_' + key]))
        die(`include_${key} 和 exclude_${key} 不能同时使用`);
    }
  } else if (next.listen_port !== item.value.listen_port || 'listen_port' in unset) {
    if (type(next.listen_port) != 'int' || next.listen_port < 1 || next.listen_port > 65535)
      die('端口范围为 1–65535');
  }
  if (exists(patch, 'users')) {
    if (next.type != 'mixed') die('此入站不支持用户列表');
    validate_users(patch.users);
  }
  if (exists(patch, 'network') && (next.type != 'tproxy' || !(patch.network in [ 'tcp', 'udp' ])))
    die('请选择 TCP、UDP 或全部');
  if (exists(patch, 'udp_nat_max') && (type(patch.udp_nat_max) != 'int' || patch.udp_nat_max < 0 ||
      patch.udp_nat_max > 4294967295)) die('udp_nat_max 必须是 32 位无符号整数');
  for (let key in [ 'udp_mapping', 'udp_filtering' ])
    if (exists(patch, key) && !(patch[key] in [ 'endpoint_independent', 'address_dependent', 'address_and_port_dependent' ]))
      die('无效的 UDP NAT 行为');
}

function change_inbounds(uci, name, site, data) {
  let local = read_items(uci, '@device', site);
  if (data.revision !== inbound_snapshot(name, local).revision) die('入站配置已发生变化，请刷新后重新打开');
  if (type(data.ops) != 'array' || !length(data.ops)) die('无效的修改请求');
  for (let op in data.ops) {
    if (op.kind != 'inbound' || exists(op, 'values')) die('无效的原生入站请求');
    if (op.action == 'order') {
      // Reorder custom entries only. TUN and managed listeners keep their slots.
      local = reorder(local, op.ids, custom_inbound);
      continue;
    }
    check_id(op.id);
    let item = filter(local, (entry) => entry.id == op.id)[0];
    if (op.action == 'add') {
      const protocol = op.value?.type;
      if (item || !(protocol in [ 'mixed', 'tproxy' ]) || index(op.id, protocol + '_') != 0)
        die('无效或重复的入站标识');
      if (op.value.listen_port == null) die('请填写监听端口');
      item = { kind: 'inbound', id: op.id, value: { type: protocol }, extra: { enabled: '0' } };
      push(local, item);
    } else if (!custom_inbound(item) && !builtin_tun(item)) die('找不到可编辑的入站');
    else if (op.action == 'delete') {
      if (builtin_tun(item)) die('内置入站不可删除');
      local = filter(local, (entry) => entry != item);
      continue;
    } else if (op.action != 'set') die('无效的入站操作');

    const patch = op.value ?? {};
    const next = patch_native('inbound', item.value, patch, op.unset ?? []);
    validate_inbound(item, next, patch, op.unset ?? []);
    if (op.action == 'add' || next.tag !== item.value.tag) {
      if (type(next.tag) != 'string' || !length(trim(next.tag)) || match(next.tag, /[\r\n]/) ||
          next.tag == 'dns-in' || length(filter(local, (v) => v.kind == 'inbound' && v != item && v.value.tag == next.tag)))
        die('入站标签无效或已被使用');
    }
    item.value = next;
    patch_extra(item, op.extra);
  }
  const inbounds = map(filter(local, (item) => item.kind == 'inbound'), (item) => item.value);
  const changed = sprintf('%J', inbounds) != sprintf('%J', site.inbounds ?? []);
  if (changed) site.inbounds = inbounds;
  save_extras(uci, '@device', local);
  return changed;
}

// Resolve each namespace independently, against the final result of the batch.
// Only known references are rewritten. Transport headers and user maps are data.
function update_references(previous, source, local) {
  const changes = { outbound: {}, endpoint: {}, dns_server: {}, rule_set: {}, http_client: {} };
  const current = {};
  for (let item in source)
    if (changes[item.kind]) current[item.kind + '/' + item.id] = item.value.tag;
  let changed = false;
  for (let item in previous) {
    const tag = item.value.tag;
    if (!tag || !changes[item.kind]) continue;
    const next = current[item.kind + '/' + item.id];
    if (next === tag) continue;
    changes[item.kind][tag] = next ?? null;
    // Endpoints share the outbound namespace, but ordinary outbounds never
    // rename an identically tagged inbound.
    if (item.kind == 'endpoint') changes.outbound[tag] = next ?? null;
    changed = true;
  }
  if (!changed) return;

  function ref(kind, value) {
    const table = changes[kind];
    if (type(value) != 'string' || !exists(table, value)) return value;
    if (!table[value]) die(`仍有配置引用 ${value}，请先修改引用`);
    return table[value];
  }
  function rewrite(obj, key, kind) {
    const v = obj?.[key];
    if (type(v) == 'string') obj[key] = ref(kind, v);
    else if (type(v) == 'array') obj[key] = map(v, (s) => ref(kind, s));
  }
  function resolver(obj, key) {
    if (type(obj[key]) == 'object') rewrite(obj[key], 'server', 'dns_server');
    else rewrite(obj, key, 'dns_server');
  }
  function rule_refs(rule, dns) {
    rewrite(rule, 'rule_set', 'rule_set');
    rewrite(rule, 'outbound', 'outbound');
    if (dns || rule.action == 'resolve') rewrite(rule, 'server', 'dns_server');
    for (let tag in array(rule.inbound))
      if (exists(changes.endpoint, tag) && length(filter(local, (i) => i.kind == 'inbound' && i.value.tag === tag)))
        die('入站与端点共用标签 ' + tag + '，请先消除规则引用歧义');
    rewrite(rule, 'inbound', 'endpoint');
    rewrite(rule, 'preferred_by', dns ? 'dns_server' : 'endpoint');
    for (let key in [ 'dns_server_address', 'dns_search_domain' ]) {
      if (type(rule[key]) != 'object' || !length(keys(changes.dns_server))) continue;
      const renamed = {};
      for (let tag, value in rule[key]) {
        const name = ref('dns_server', tag);
        if (exists(renamed, name)) die('DNS 映射键重名');
        renamed[name] = value;
      }
      rule[key] = renamed;
    }
    for (let child in rule.rules ?? []) rule_refs(child, dns);
  }
  function dial(obj, listener) {
    if (type(obj) == 'array') {
      for (let v in obj) dial(v);
    } else if (type(obj) == 'object') {
      if (!listener) rewrite(obj, 'detour', 'outbound');
      resolver(obj, 'domain_resolver');
      rewrite(obj, 'http_client', 'http_client');
      for (let key, v in obj)
        if (!(key in [ 'headers', 'extra_headers', 'users', 'rule_set' ]) && type(v) in [ 'object', 'array' ]) dial(v);
    }
  }
  function removed(tag) {
    return exists(changes.outbound, tag) && changes.outbound[tag] == null;
  }
  function members(obj, key) {
    if (obj[key] == null) return;
    const tags = array(obj[key]);
    if (!length(filter(tags, (tag) => exists(changes.outbound, tag)))) return;
    obj[key] = map(filter(tags, (s) => !removed(s)), (s) => ref('outbound', s));
  }
  for (let item in [ ...source, ...local ]) {
    const v = item.value, k = item.kind;
    if (k == 'dns') rewrite(v, 'final', 'dns_server');
    else if (k == 'route') {
      rewrite(v, 'final', 'outbound');
      resolver(v, 'default_domain_resolver');
      rewrite(v, 'default_http_client', 'http_client');
    } else if (k in RULES) rule_refs(v, k == 'dns_rule');
    else if (k == 'clash_api') rewrite(v, 'external_ui_download_detour', 'outbound');
    else if (k == 'rule_set') rewrite(v, 'http_client', 'http_client');
    else if (k == 'outbound' && v.type in GROUPS) {
      if (v.default && removed(v.default)) delete v.default;
      rewrite(v, 'default', 'outbound');
      members(v, 'outbounds');
      members(item.extra.members, 'include_other_group');
    } else {
      if (k == 'dns_server' && v.type == 'tailscale') rewrite(v, 'endpoint', 'endpoint');
      if (k == 'inbound') {
        rewrite(v, 'route_address_set', 'rule_set');
        rewrite(v, 'route_exclude_address_set', 'rule_set');
      }
      dial(v, k in [ 'inbound', 'service' ]);
    }
  }
}

function reconcile_endpoints(previous, next, local) {
  const renamed = match_endpoints(previous, next);
  if (length(renamed)) update_references(renamed, next, local);
}

// Both device JSON and visual edits must keep Hako's control endpoint usable.
function check_clash_controller(address) {
  if (type(address) != 'string' || !length(trim(address)))
    die('external_controller 必填，请填写 Clash API 监听地址');
  const colon = rindex(address, ':');
  if (colon < 1) die('external_controller 请填写地址和端口，如 127.0.0.1:9090');
  const host = substr(address, 0, colon);
  const port = substr(address, colon + 1);
  if (!match(port, /^[0-9]{1,5}$/) || +port < 1 || +port > 65535)
    die('external_controller 端口范围为 1–65535');
  if (index(host, ':') >= 0 || substr(host, 0, 1) == '[') {
    const ipv6 = match(host, /^\[([0-9a-fA-F:.]+)\]$/);
    if (!ipv6 || length(iptoarr(ipv6[1])) != 16)
      die('external_controller 请填写有效的 IPv6 地址并加方括号，如 [::1]:9090');
  } else if (match(host, /^[0-9.]+$/)) {
    if (length(iptoarr(host)) != 4) die('external_controller 请填写有效的 IPv4 地址');
  } else {
    const name = replace(host, /\.$/, '');
    if (length(name) > 253 || !length(name)) die('external_controller 主机名无效');
    for (let label in split(name, '.'))
      if (!match(label, /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/))
        die('external_controller 请填写有效的 IP 地址或主机名');
  }
}

// A stopped endpoint does not reach sing-box check. Validate the required
// interface and peer fields without copying secrets into error messages.
function check_wireguard(v) {
  function prefixes(values, field) {
    if (!length(values)) die(field + ' 至少需要一个地址段');
    for (let value in array(values)) {
      const parts = type(value) == 'string' ? match(value, /^(.+)\/([0-9]+)$/) : null;
      const ip = parts ? iptoarr(parts[1]) : null;
      if (!ip || +parts[2] > length(ip) * 8) die(field + ' 请填写有效的 IPv4 或 IPv6 地址及前缀长度');
    }
  }
  function key(value, field) {
    if (type(value) != 'string' || !match(value, /^[A-Za-z0-9+\/]{43}=$/))
      die(field + ' 请填写 Base64 编码的 32 字节密钥');
  }
  function port(value, field) {
    if (value != null && (type(value) != 'int' || value < 0 || value > 65535)) die(field + ' 范围为 0–65535');
  }
  prefixes(v.address, 'address');
  key(v.private_key, 'private_key');
  port(v.listen_port, 'listen_port');
  if (type(v.peers) != 'array' || !length(v.peers)) die('请至少添加一个对等方');
  for (let peer in v.peers) {
    if (type(peer) != 'object') die('对等方格式错误');
    key(peer.public_key, 'public_key');
    if (peer.pre_shared_key) key(peer.pre_shared_key, 'pre_shared_key');
    prefixes(peer.allowed_ips, 'allowed_ips');
    port(peer.port, 'port');
    port(peer.persistent_keepalive_interval, 'persistent_keepalive_interval');
    const r = peer.reserved;
    if (r != null && !(type(r) == 'string' && match(r, /^[A-Za-z0-9+\/]{4}$/)) &&
        !(type(r) == 'array' && length(r) == 3 && !length(filter(r, (n) => type(n) != 'int' || n < 0 || n > 255))))
      die('reserved 必须包含 3 个字节');
  }
}

function check_value(kind, item, old) {
  const v = item.value;
  if (kind == 'clash_api') check_clash_controller(v.external_controller);
  if (kind == 'service') {
    if (v.type != 'api') die('设备服务仅支持 API');
    if (!has_api_listener(v)) die('请填写监听地址和端口（1–65535）');
  }
  if (kind in [ 'outbound', 'endpoint', 'rule_set', 'http_client', 'dns_server' ] && (!old || old.tag !== v.tag)) {
    if (type(v.tag) != 'string' || !length(trim(v.tag)) || match(v.tag, /[\r\n]/) ||
        (kind in [ 'outbound', 'endpoint' ] && v.tag == 'GLOBAL')) die('标签无效');
  }
  if (kind == 'outbound') {
    if (!v.type || (old && (old.type in GROUPS) != (v.type in GROUPS))) die('出站类型无效');
    const sub = item.extra.subscription;
    if (sub?.enabled && !match(sub.policy_path, /^https?:\/\/[^[:space:]]+$/i)) die('请检查订阅地址');
  }
  if (kind in RULES && v.type == 'logical' && (type(v.rules) != 'array' || !length(v.rules)))
    die('逻辑规则至少需要一条子规则');
}

function change_profile(uci, name, doc, site, data) {
  const previous = read_items(uci, name, doc);
  const device = read_items(uci, '@device', site);
  if (data.revision !== snapshot(name, previous, device).revision) die('配置已发生变化，请刷新后重新打开');
  if (type(data.ops) != 'array' || !length(data.ops)) die('无效的修改请求');
  const originalSite = sprintf('%J', site);
  let items = [ ...previous, ...device ];
  let profileChanged = false, deviceChanged = false;
  const subscriptions = [];
  for (let op in data.ops) {
    if (type(op) != 'object' || exists(op, 'values')) die('无效的原生配置请求');
    const kind = op.kind;
    if (kind in DEVICE) deviceChanged = true;
    else if (kind in PROFILE) {
      if (uci.get('hako', 'profile_' + name, 'type') == 'remote') die('远程配置只读，请先复制为本地配置');
      profileChanged = true;
    } else die('无效的配置类别');

    if (op.action == 'restore' && kind in RULES) {
      const defaults = template_rules(kind, items);
      if (!length(defaults)) die('默认模板中没有规则');
      items = [ ...filter(items, (v) => v.kind != kind), ...defaults ];
      continue;
    }
    if (op.action == 'order' && kind in RULES) {
      const builtin = (v) => v.kind == kind && !!v.extra.builtin;
      const fixed = map(filter(items, builtin), (v) => v.id);
      if (kind == 'dns_rule') {
        items = reorder(items, op.ids, (v) => v.kind == kind);
        if (sprintf('%J', map(filter(items, builtin), (v) => v.id)) != sprintf('%J', fixed))
          die('内置 DNS 规则的相对顺序不可修改');
      } else {
        items = reorder(items, op.ids, (v) => v.kind == kind && !v.extra.builtin);
      }
      continue;
    }
    const id = op.id;
    check_id(id);
    if (kind == 'outbound' && id in [ 'global', 'direct' ]) die('不能修改内置出站');
    const at = index(map(items, (v) => v.kind == kind ? v.id : null), id);
    const old = at >= 0 ? items[at] : null;
    if (op.action == 'add') {
      if (old || (kind in SINGLE && (id != kind || length(filter(items, (v) => v.kind == kind)))))
        die('配置项已存在或无法创建');
    } else {
      if (!old) die('配置项已变化，请刷新');
      if (is_fakeip_server(old) && (op.action == 'delete' || (op.value?.type ?? 'fakeip') != 'fakeip' ||
          'type' in (op.unset ?? []) || op.extra?.enabled === false))
        die('内置 DNS 服务器不能删除、停用或更换类型');
      if (kind == 'endpoint' && !(old.value.type in ENDPOINTS)) die('暂不支持编辑此类型的端点');
      if (kind == 'route_rule' && old.extra.builtin) die('固定的内置路由规则不可修改');
      if (op.action == 'delete') {
        if (kind in SINGLE || old.extra.builtin) die('内置配置不可删除');
        if (kind == 'http_client' && length(filter(items, (v) => v.kind == kind)) <= 1)
          die('至少需要保留一个 HTTP 客户端');
        splice(items, at, 1);
        continue;
      }
      if (op.action != 'set') die('无效的配置操作');
    }
    const next = {
      kind, id, extra: { ...(old?.extra ?? {}) },
      value: patch_native(kind, old?.value ?? {}, op.value ?? {}, op.unset ?? [])
    };
    const group = kind == 'outbound' && next.value.type in GROUPS;
    if (group && !old) group_extra(next.extra);
    patch_extra(next, op.extra);
    if (group) {
      const sub = next.extra.subscription;
      const saved = old?.extra.subscription;
      if (sub.enabled) push(subscriptions, id);
      else if (saved?.policy_path && !sub.policy_path) {
        // Hidden controls do not detach a subscription.
        next.extra.subscription = { ...saved, enabled: false };
      } else if (saved?.policy_path && (sub.policy_path != saved.policy_path || sub.user_agent != saved.user_agent)) {
        // Keep the old cache on disk, but never use it for another source.
        next.extra.last_update = '0';
      }
    }
    check_value(kind, next, old?.value);
    if (kind == 'endpoint') {
      if (!(next.value.type in ENDPOINTS) || (old && old.value.type != next.value.type))
        die('端点类型无效或已更改');
      if (next.value.tag !== old?.value.tag && (next.value.tag == 'dns-in' ||
          length(filter(device, (i) => i.kind == 'inbound' && i.value.tag == next.value.tag))))
        die('端点标签已被入站使用');
      if (next.value.type == 'wireguard') {
        if (op.action == 'add' || op.value || op.unset) check_wireguard(next.value);
      } else if (!next.value.state_directory && (!old || old.value.state_directory)) {
        next.value.state_directory = tailscale_directory(name, id);
      }
    }
    if (old) items[at] = next;
    else if (kind == 'route_rule') {
      // New rules take priority over existing custom rules, never over the built-ins.
      let pos = 0;
      while (pos < length(items) && (items[pos].kind != kind || items[pos].extra.builtin)) pos++;
      splice(items, pos, 0, next);
    } else push(items, next);
  }
  const source = filter(items, (item) => item.kind in PROFILE);
  const local = filter(items, (item) => !(item.kind in PROFILE));
  if (profileChanged) {
    if (length(filter(data.ops, (op) => op.kind == 'dns_server')))
      check_dns_servers(previous, source);
    update_references(previous, source, local);
    assemble(doc, source, false);
    save_extras(uci, name, source);
  }
  if (deviceChanged || sprintf('%J', site) != originalSite) {
    deviceChanged = true;
    assemble(site, local, true);
    save_extras(uci, '@device', local);
  }
  return { profileChanged, deviceChanged, previous, subscriptions, source };
}

export { referenced_inbound, reconcile_endpoints, check_dns_servers, inbound_users, inbound_snapshot, snapshot, item_view, template_rules, settings, change_settings, change_inbounds, change_profile, check_clash_controller };
