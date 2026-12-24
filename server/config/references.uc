'use strict';
import { array, GROUPS } from './native.uc';

/** @param {string|object} value */
export function reference_tag(value) {
  return type(value) == 'object' ? value.tag : value;
};

// The same endpoint can appear in a group more than once, with different
// parameters. Key order in a JSON object must not affect membership.
/** @param {string|object} value */
export function reference_key(value) {
  if (type(value) == 'object')
    return sprintf('%J', [ value.tag, value.peer, value.exit_node ]);
  return sprintf('%J', [ value, null, null ]);
};

// Resolve each namespace independently, against the final result of the batch.
// Only known references are rewritten. Transport headers and user maps are data.
/**
 * @param {array} previous
 * @param {array} source
 * @param {array} local
 * @param {function} [visit]
 */
export function update_references(previous, source, local, visit) {
  const changes = { inbound: {}, outbound: {}, endpoint: {}, dns_server: {}, rule_set: {}, http_client: {} };
  const current = {}, endpoints = {}, peers = {};
  for (let item in [ ...source, ...local ]) {
    if (changes[item.kind]) current[item.kind + '/' + item.id] = item.value.tag;
    if (item.kind == 'endpoint') endpoints[item.id] = item.value;
  }
  let changed = false;
  for (let item in previous) {
    const tag = item.value.tag;
    if (!tag || !changes[item.kind]) continue;
    const next = current[item.kind + '/' + item.id];
    // A peer's public key stays stable when its optional label changes.
    if (item.kind == 'endpoint' && item.value.type == 'wireguard' && endpoints[item.id]) {
      const byKey = {}, labels = {};
      for (let peer in endpoints[item.id].peers ?? []) {
        byKey[peer.public_key] = peer;
        if (peer.tag) labels[peer.tag] = true;
      }
      for (let peer in item.value.peers ?? []) {
        if (!peer.tag) continue;
        const same = byKey[peer.public_key];
        if (same?.tag === peer.tag || (!same && labels[peer.tag])) continue;
        peers[tag] ??= {};
        peers[tag][peer.tag] = same?.tag ?? null;
        changed = true;
      }
    }
    if (next === tag) continue;
    changes[item.kind][tag] = next ?? null;
    // Endpoints share the outbound namespace, but ordinary outbounds never
    // rename an identically tagged inbound.
    if (item.kind == 'endpoint') changes.outbound[tag] = next ?? null;
    changed = true;
  }
  if (!changed && !visit) return;

  let owner, field;
  /**
   * @param {string} kind
   * @param {string|object} value
   */
  function ref(kind, value) {
    if (kind == 'outbound' && type(value) == 'object') {
      const name = value.tag;
      if (type(name) != 'string' || !length(name)) die('出站引用缺少标签');
      const next = { ...value, tag: ref(kind, name) };
      if (value.peer && peers[name] && value.peer in peers[name]) {
        next.peer = peers[name][value.peer];
        if (!next.peer) die('仍有配置引用对等方 ' + value.peer + '，请先修改引用');
      }
      return next;
    }
    if (visit && type(value) == 'string' && length(value)) visit(owner, field, kind, value);
    const table = changes[kind];
    if (type(value) != 'string' || !(value in table)) return value;
    if (!table[value]) die(`仍有配置引用 ${value}，请先修改引用`);
    return table[value];
  }
  /**
   * @param {object} obj
   * @param {string} key
   * @param {string} kind
   */
  function rewrite(obj, key, kind) {
    field = key;
    const v = obj?.[key];
    if (type(v) == 'string' || (kind == 'outbound' && type(v) == 'object')) obj[key] = ref(kind, v);
    else if (type(v) == 'array') obj[key] = map(v, (s) => ref(kind, s));
  }
  /**
   * @param {object} obj
   * @param {string} key
   */
  function resolver(obj, key) {
    if (type(obj[key]) == 'object') rewrite(obj[key], 'server', 'dns_server');
    else rewrite(obj, key, 'dns_server');
  }
  /**
   * @param {{action: string, inbound: array, rules: array}} rule
   * @param {boolean} dns
   */
  function rule_refs(rule, dns) {
    rewrite(rule, 'rule_set', 'rule_set');
    rewrite(rule, 'outbound', 'outbound');
    if (dns || rule.action == 'resolve') rewrite(rule, 'server', 'dns_server');
    for (let tag in array(rule.inbound))
      if (tag in changes.endpoint && length(filter(local, (i) => i.kind == 'inbound' && i.value.tag === tag)))
        die('入站与端点共用标签 ' + tag + '，请先消除规则引用歧义');
    // A rule can name an inbound or an endpoint. Apply exactly one rename.
    /** @param {string} tag */
    function from(tag) {
      if (visit) visit(owner, 'inbound', 'origin', tag);
      const kind = tag in changes.inbound ? 'inbound' : 'endpoint';
      return tag in changes[kind] ? ref(kind, tag) : tag;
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
        if (name in renamed) die('DNS 映射键重名');
        renamed[name] = value;
      }
      rule[key] = renamed;
    }
    for (let child in rule.rules ?? []) rule_refs(child, dns);
  }
  /**
   * @param {object} obj
   * @param {boolean} [listener]
   */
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
  /** @param {string|object} value */
  function removed(value) {
    const tag = reference_tag(value);
    return tag in changes.outbound && changes.outbound[tag] == null;
  }
  /**
   * @param {object} obj
   * @param {string} key
   */
  function members(obj, key) {
    if (obj[key] == null) return;
    field = key;
    const kind = key == 'include_other_group' ? 'group' : 'outbound';
    if (visit) {
      for (let value in array(obj[key])) visit(owner, key, kind, reference_tag(value));
      return;
    }
    const tags = array(obj[key]);
    if (!length(filter(tags, (v) => reference_tag(v) in changes.outbound || peers[reference_tag(v)]))) return;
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
    else if (k == 'profile_service') {
      if (v.type != 'derp') continue;
      rewrite(v, 'verify_client_endpoint', 'endpoint');
      rewrite(v, 'verify_client_inbound', 'inbound');
      rewrite(v, 'detour', 'inbound');
      if (type(v.stun) == 'object') rewrite(v.stun, 'detour', 'inbound');
      for (let client in array(v.verify_client_url))
        if (type(client) == 'object') rewrite(client, 'tag', 'http_client');
      dial(v.verify_client_url);
      dial(v.mesh_with);
      dial(v.tls);
    } else if (k == 'outbound' && v.type in GROUPS) {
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
