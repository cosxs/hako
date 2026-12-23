'use strict';
import { array, GROUPS } from './native.uc';

// Resolve each namespace independently, against the final result of the batch.
// Only known references are rewritten. Transport headers and user maps are data.
export function update_references(previous, source, local, visit) {
  const changes = { inbound: {}, outbound: {}, endpoint: {}, dns_server: {}, rule_set: {}, http_client: {} };
  const current = {};
  for (let item in [ ...source, ...local ])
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
  if (!changed && !visit) return;

  let owner, field;
  function ref(kind, value) {
    if (visit && type(value) == 'string' && length(value)) visit(owner, field, kind, value);
    const table = changes[kind];
    if (type(value) != 'string' || !exists(table, value)) return value;
    if (!table[value]) die(`仍有配置引用 ${value}，请先修改引用`);
    return table[value];
  }
  function rewrite(obj, key, kind) {
    field = key;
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
    // A rule can name an inbound or an endpoint. Apply exactly one rename.
    function from(tag) {
      if (visit) visit(owner, 'inbound', 'origin', tag);
      const kind = exists(changes.inbound, tag) ? 'inbound' : 'endpoint';
      return exists(changes[kind], tag) ? ref(kind, tag) : tag;
    }
    if (type(rule.inbound) == 'array') rule.inbound = map(rule.inbound, from);
    else if (type(rule.inbound) == 'string') rule.inbound = from(rule.inbound);
    rewrite(rule, 'preferred_by', dns ? 'dns_server' : 'endpoint');
    for (let key in [ 'dns_server_address', 'dns_search_domain' ]) {
      if (type(rule[key]) != 'object' || (!visit && !length(keys(changes.dns_server)))) continue;
      field = key;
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
      rewrite(obj, 'detour', listener ? 'inbound' : 'outbound');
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
    if (visit) for (let name in tags) visit(owner, key, key == 'include_other_group' ? 'group' : 'outbound', name);
    if (!length(filter(tags, (tag) => exists(changes.outbound, tag)))) return;
    obj[key] = map(filter(tags, (s) => !removed(s)), (s) => ref('outbound', s));
  }
  for (let item in [ ...source, ...local ]) {
    owner = item;
    const v = item.value, k = item.kind;
    if (k == 'dns') rewrite(v, 'final', 'dns_server');
    else if (k == 'route') {
      rewrite(v, 'final', 'outbound');
      resolver(v, 'default_domain_resolver');
      rewrite(v, 'default_http_client', 'http_client');
    } else if (k in ['route_rule', 'dns_rule']) rule_refs(v, k == 'dns_rule');
    else if (k == 'clash_api') rewrite(v, 'external_ui_download_detour', 'outbound');
    else if (k == 'rule_set') rewrite(v, 'http_client', 'http_client');
    else if (k == 'outbound' && v.type in GROUPS) {
      if (v.default && removed(v.default)) delete v.default;
      rewrite(v, 'default', 'outbound');
      members(v, 'outbounds');
      if (item.extra.members) members(item.extra.members, 'include_other_group');
    } else {
      if (k == 'dns_server' && v.type == 'tailscale') rewrite(v, 'endpoint', 'endpoint');
      if (k == 'inbound') {
        rewrite(v, 'route_address_set', 'rule_set');
        rewrite(v, 'route_exclude_address_set', 'rule_set');
      }
      dial(v, k in [ 'inbound', 'service' ]);
    }
  }
};
