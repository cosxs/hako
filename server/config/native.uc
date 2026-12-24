// Native profile storage. The device fragment and the profile are independent
// documents. Only UI state, identities and provider settings belong in UCI.
'use strict';
import { readfile, realpath } from 'fs';

/**
 * @typedef {object} SingBoxConfig
 * @property {object} [log]
 * @property {array} [inbounds]
 * @property {array} [services]
 * @property {object} [experimental]
 * @property {object} [dns]
 * @property {object} [ntp]
 * @property {array} [http_clients]
 * @property {array} [outbounds]
 * @property {array} [endpoints]
 * @property {object} [route]
 */

/**
 * @typedef {object} GroupOptions
 * @property {array} [include_other_group]
 * @property {string} [include_all_proxies]
 * @property {string} [policy_regex_filter]
 * @property {object} [members]
 * @property {object} [subscription]
 */

/** @param {string} name */
export function valid_name(name) {
  return type(name) == 'string' && match(name, /^[a-z0-9_]{1,32}$/);
};

/** @param {{policy_path: string, subscription_enabled: string}} section */
function subscription_enabled(section) {
  return !!section?.policy_path && section.subscription_enabled == '1';
}

const ROOT = getenv('HAKO_ROOT') || '/etc/hako';
const TEMPLATES = getenv('HAKO_TEMPLATE_DIR') || '/usr/share/hako/template';
const PROFILES = ROOT + '/profiles';
const MEMBER_KEYS = [ 'include_other_group', 'include_all_proxies', 'policy_regex_filter' ];
const SUBSCRIPTION_KEYS = [ 'policy_path', 'update_interval', 'external_policy_name_prefix', 'user_agent' ];
const EXTRA = [ ...MEMBER_KEYS, ...SUBSCRIPTION_KEYS, 'subscription_enabled', 'last_update' ];
const GROUPS = [ 'selector', 'urltest' ];

/**
 * @param {string|number|boolean|object|array|null} v
 * @returns {array}
 */
function array(v) {
  if (type(v) == 'array') return v;
  return v == null || v === '' ? [] : [v];
}

/** @param {string} tag */
export function valid_tag(tag) {
  return type(tag) == 'string' && length(trim(tag)) && !match(tag, /[\r\n]/);
};

// An omitted or zero port would make sing-box allocate a temporary port.
/** @param {{listen: string, listen_port: integer}} v */
function has_service_listener(v) {
  return type(v.listen) == 'string' && length(trim(v.listen)) &&
    type(v.listen_port) == 'int' && v.listen_port >= 1 && v.listen_port <= 65535;
}

// Resolve relative paths as sing-box does with -D /var/run/hako. Only
// compare normalized paths; keep the user's original spelling in JSON.
/** @param {string} [path] */
function state_path(path) {
  if (path == null || path === '') path = 'tailscale';
  if (type(path) != 'string') die('state_directory 必须是路径');
  if (substr(path, 0, 1) != '/') path = '/var/run/hako/' + path;
  const parts = [];
  for (let segment in split(path, '/')) {
    if (segment == '' || segment == '.') continue;
    if (segment == '..') pop(parts);
    else push(parts, segment);
  }
  // A new directory often doesn't exist yet. Resolve its existing parent.
  const tail = [];
  while (length(parts)) {
    const resolved = realpath('/' + join('/', parts));
    if (resolved) return join('/', [ resolved, ...tail ]);
    unshift(tail, pop(parts));
  }
  return '/' + join('/', tail);
}

/** @param {string} profile */
function tailscale_base(profile) {
  if (!valid_name(profile)) die('配置标识无效');
  return (getenv('HAKO_TAILSCALE_ROOT') || '/etc/hako/tailscale') + '/' + profile + '/';
}

// Never use a mutable display tag as the Tailscale identity directory.
/**
 * @param {string} profile
 * @param {string} id
 */
function tailscale_directory(profile, id) {
  if (!valid_name(profile) || !match(id, /^[A-Za-z0-9_]{1,64}$/)) die('端点标识无效');
  return tailscale_base(profile) + id;
}

/** @param {string} id */
function profile_file(id) {
  if (!valid_name(id)) die('配置标识无效');
  return `${PROFILES}/${id}.json`;
}

/**
 * @param {string} path
 * @returns {object}
 */
function load_document(path) {
  let data;
  const raw = readfile(path);
  if (raw != null) {
    try { data = json(raw); } catch (e) {}
  }
  if (type(data) != 'object') die(`无法读取 JSON 对象 ${path}`);
  return data;
}

// A compact local identity, never used for authentication. Duplicate rules
// are disambiguated by occurrence. A reordered rule takes its metadata along.
/** @param {string} text */
function fingerprint(text) {
  let n = 5381;
  for (let i = 0; i < length(text); i++)
    n = ((n * 33) ^ ord(text, i)) & 0xffffffff;
  return sprintf('%08x', n);
}

/** @param {string|number|boolean|object|array|null} v */
function canonical(v) {
  if (type(v) == 'array') return map(v, canonical);
  if (type(v) != 'object') return v;
  const result = {};
  for (let k in sort(keys(v))) result[k] = canonical(v[k]);
  return result;
}

/**
 * @param {string} kind
 * @param {{tag: string}} value
 * @param {object} counts
 */
function identity(kind, value, counts) {
  let key = kind;
  if (kind in [ 'dns_rule', 'route_rule' ])
    key += '_' + fingerprint(sprintf('%J', canonical(value)));
  else if (value.tag)
    key += '_' + fingerprint(value.tag);
  const occurrence = counts[key] ?? 0;
  counts[key] = occurrence + 1;
  return occurrence ? `${key}_${occurrence}` : key;
}

/** @param {string} kind */
function extension_keys(kind) {
  const fields = [];
  if (kind in [ 'inbound', 'dns_rule', 'route_rule' ]) push(fields, 'builtin');
  if (kind in [ 'inbound', 'outbound' ]) push(fields, 'hidden');
  if (kind in [ 'inbound', 'dns_rule', 'route_rule', 'dns_server', 'outbound', 'endpoint', 'http_client', 'rule_set', 'profile_service' ])
    push(fields, 'enabled');
  if (kind == 'outbound') push(fields, ...EXTRA);
  return fields;
}

// Keep UCI options flat and stable. The editor and generator deal in
// separate members and subscription objects, not provider fields on nodes.
/** @param {GroupOptions} extra */
function group_extra(extra) {
  const members = {
    include_other_group: array(extra.include_other_group),
    include_all_proxies: extra.include_all_proxies == '1',
    policy_regex_filter: extra.policy_regex_filter ?? ''
  };
  const subscription = { enabled: subscription_enabled(extra) };
  for (let key in SUBSCRIPTION_KEYS)
    subscription[key] = extra[key] ?? (key == 'update_interval' ? '24h' : '');
  for (let key in [ ...MEMBER_KEYS, ...SUBSCRIPTION_KEYS, 'subscription_enabled' ]) delete extra[key];
  extra.members = members;
  extra.subscription = subscription;
  return extra;
}

/** @param {{members: object, subscription: object}} extra */
function storage_extra(extra) {
  if (!extra?.subscription) return extra ?? {};
  const sub = extra.subscription;
  const fields = { ...extra, ...extra.members };
  fields.include_all_proxies = extra.members.include_all_proxies ? '1' : null;
  if (sub.policy_path || sub.user_agent || sub.external_policy_name_prefix || sub.update_interval != '24h') {
    for (let key in SUBSCRIPTION_KEYS) fields[key] = sub[key];
    fields.subscription_enabled = sub.enabled ? '1' : '0';
  }
  return fields;
}

/**
 * @param {uci.cursor} uci
 * @param {string} owner
 */
function extensions(uci, owner) {
  const result = {};
  uci.foreach('hako', 'extension', (s) => {
    if (s.owner == owner) result[s.key] = s;
  });
  return result;
}

/**
 * @param {uci.cursor|null} uci
 * @param {string} owner
 * @param {SingBoxConfig} doc
 * @param {boolean} [runtime]
 * @returns {array}
 */
function read_items(uci, owner, doc, runtime) {
  const items = [], counts = {}, records = uci ? extensions(uci, owner) : {};
  // An edited rule may still own its former content-derived ID when the
  // original rule is added a second time. Never give two rows that same ID.
  const used = {}, reserved = {};
  for (let key, record in records)
    if (record.id) reserved[record.id] = true;
  /**
   * @param {string} kind
   * @param {object|null} value
   */
  function add(kind, value) {
    if (value == null) return;
    if (type(value) != 'object') die(`${kind} 必须是对象`);
    // Reference checks use tags from the rendered plan. Runtime-only
    // rows never need content fingerprints or UCI identity lookups.
    if (runtime) {
      push(items, { kind, value, extra: {} });
      return;
    }
    const key = identity(kind, value, counts);
    const ext = records[key];
    const extra = {};
    for (let k in extension_keys(kind))
      if (ext?.[k] != null) extra[k] = ext[k];
    if (kind == 'outbound' && value.type in GROUPS) group_extra(extra);
    let id = ext?.id || key;
    if (used[id] || (!ext?.id && reserved[id])) {
      let n = 0;
      id = key;
      while (used[id] || reserved[id]) id = key + '_' + (++n);
    }
    used[id] = true;
    push(items, { kind, value, id, extra });
  }
  if (owner == '@device') {
    add('log', doc.log);
    for (let v in doc.inbounds ?? []) add('inbound', v);
    for (let v in doc.services ?? []) if (v.type == 'api') add('service', v);
    for (let k in [ 'cache_file', 'clash_api' ]) add(k, doc.experimental?.[k]);
  } else {
    // The local API is overlaid at runtime. Preserve the profile's services in order.
    for (let v in doc.services ?? []) add('profile_service', v);
    add('dns', doc.dns);
    for (let v in doc.dns?.servers ?? []) add('dns_server', v);
    for (let v in doc.dns?.rules ?? []) add('dns_rule', v);
    add('ntp', doc.ntp);
    for (let v in doc.http_clients ?? []) add('http_client', v);
    for (let v in doc.outbounds ?? []) add('outbound', v);
    for (let v in doc.endpoints ?? []) add('endpoint', v);
    add('route', doc.route);
    for (let v in doc.route?.rule_set ?? []) add('rule_set', v);
    for (let v in doc.route?.rules ?? []) add('route_rule', v);
  }
  return items;
}

// Store only non-native properties. An item's id survives tag edits, so
// subscriber cache names and bindings never depend on a display name.
/**
 * @param {uci.cursor} uci
 * @param {object} prior
 */
function require_delete(uci, prior) {
  if (!uci.delete('hako', prior['.name'])) die('无法删除扩展记录');
}

/**
 * @param {uci.cursor} uci
 * @param {string} owner
 * @param {array} items
 */
function save_extras(uci, owner, items) {
  const existing = extensions(uci, owner);
  // Delete and recreate only changed bindings. A normal field edit leaves
  // all UCI sections and their ordering untouched.
  const counts = {};
  for (let item in items) {
    const key = identity(item.kind, item.value, counts);
    const fields = storage_extra(item.extra);
    const extra = {};
    for (let k in extension_keys(item.kind)) {
      const v = fields[k];
      if (v == null || v === '' || (type(v) == 'array' && !length(v))) continue;
      if (k == 'enabled' && v != '0') continue;
      extra[k] = v;
    }
    if (!length(keys(extra)) && item.id == key) continue;
    const prior = existing[key];
    const binding = { owner, key, id: item.id, ...extra };
    if (type(prior) == 'object') {
      delete existing[key];
      const names = filter(keys(prior), name => type(name) == 'string' && substr(name, 0, 1) != '.');
      if (length(names) == length(keys(binding)) &&
          !length(filter(names, name => sprintf('%J', prior[name]) !== sprintf('%J', binding[name])))) continue;
      require_delete(uci, prior);
    }
    const id = uci.add('hako', 'extension');
    if (!id) die('无法创建扩展记录');
    for (let k, v in binding)
      if (!uci.set('hako', id, k, v)) die(`无法保存扩展 ${k}`);
  }
  for (let key, prior in existing) require_delete(uci, prior);
}

/** @param {object} v */
function without_tag(v) {
  const data = { ...v };
  delete data.tag;
  return sprintf('%J', canonical(data));
}

// Raw JSON carries no IDs. A tag-only rename or a unique, unchanged
// Tailscale state directory identifies a removed endpoint across a reorder.
/**
 * @param {array} previous
 * @param {array} next
 */
function match_endpoints(previous, next) {
  const old = filter(previous, (s) => s.kind == 'endpoint');
  const rows = filter(next, (s) => s.kind == 'endpoint');
  const missing = filter(old, (v) => !length(filter(rows, (r) => r.value.tag === v.value.tag)));
  const added = filter(rows, (v) => !length(filter(old, (r) => r.value.tag === v.value.tag)));
  const renamed = [];
  for (let row in added) {
    const candidates = filter(missing, (s) => s.value.type == row.value.type);
    if (!length(candidates)) continue;
    /** @param {{kind: string, id: string, value: object, extra: object}} s */
    const key = (s) => s.value.type == 'tailscale' && s.value.state_directory
      ? state_path(s.value.state_directory) : without_tag(s.value);
    const signature = key(row);
    const matches = filter(candidates, (s) => key(s) === signature);
    if (length(matches) != 1 || length(filter(added, (s) => key(s) === signature)) != 1)
      die('无法确认端点身份，请在端点配置中单独改名');
    const prior = matches[0];
    row.id = prior.id;
    row.extra = prior.extra;
    push(renamed, prior);
  }
  return renamed;
}

// Device JSON has no IDs. Match unchanged tags first, then only unambiguous
// tag-only edits. Never pair listeners by their position in an array.
/**
 * @param {uci.cursor} uci
 * @param {object} current
 * @param {object} next
 */
function save_device_items(uci, current, next) {
  const items = read_items(uci, '@device', next);
  const old = filter(read_items(uci, '@device', current), (i) => i.kind == 'inbound');
  const rows = filter(items, (i) => i.kind == 'inbound');
  const tags = {};
  const pending = [];
  let builtin = false;
  for (let row in rows) {
    const v = row.value;
    if (v.tag) {
      if (!valid_tag(v.tag)) die('入站标签无效');
      if (v.tag in tags) die('重复的入站标签：' + v.tag);
      tags[v.tag] = true;
    }
    const previous = filter(old, (i) => i.value.tag === v.tag && i.value.type == v.type)[0];
    if (previous) {
      if (previous.id == 'tun') builtin = true;
      continue;
    }
    if (length(filter(old, (i) => v.tag && i.value.tag == v.tag)))
      die('请先删除原入站，再使用相同标签创建其他类型的入站');
    push(pending, row);
  }
  if (!builtin && length(filter(old, (i) => i.id == 'tun' && i.value.type == 'tun')))
    die('内置 TUN 不允许删除或修改标签，请在入站配置中停用');

  const removed = filter(old, (i) => !length(filter(rows, (r) => r.value.tag === i.value.tag)));
  for (let row in pending) {
    const v = row.value;
    if (v.type == 'tun' && !builtin) {
      row.id = 'tun';
      builtin = true;
    }
    if (!(v.type in [ 'mixed', 'tproxy' ])) continue;
    const previous = filter(removed, (i) => i.value.type == v.type);
    if (!length(previous)) {
      row.extra.enabled = '0';
      continue;
    }
    const key = without_tag(v);
    const matches = filter(previous, (i) => without_tag(i.value) == key);
    if (length(matches) != 1 || length(filter(pending, (i) => without_tag(i.value) == key)) != 1)
      die('无法确认入站身份，请在入站配置中单独改名');
    row.id = matches[0].id;
    row.extra = matches[0].extra;
  }
  save_extras(uci, '@device', items);
}

/**
 * @param {uci.cursor} uci
 * @param {string} name
 * @param {string} title
 * @param {{url: string, interval: string}} [source]
 */
function set_profile(uci, name, title, source) {
  if (!valid_name(name)) die('配置标识无效');
  const id = 'profile_' + name;
  uci.set('hako', id, 'profile');
  uci.set('hako', id, 'title', title);
  uci.set('hako', id, 'type', source ? 'remote' : 'local');
  if (source) {
    uci.set('hako', id, 'url', source.url);
    uci.set('hako', id, 'update_interval', source.interval ?? '24h');
    uci.set('hako', id, 'last_update', '' + time());
  }
}

// Only the bundled template is marked. A user's identical rule stays editable.
/** @param {{action: string, clash_mode: string}} rule */
function route_marker(rule) {
  if (rule.action == 'sniff') return 'sniff';
  if (rule.action == 'hijack-dns') return 'hijack_dns';
  if (rule.clash_mode in [ 'Direct', 'Global' ]) return 'mode_' + lc(rule.clash_mode);
}

/**
 * @param {object} doc
 * @param {boolean} device
 * @returns {array}
 */
function template_items(doc, device) {
  const items = read_items(null, device ? '@device' : '@template', doc);
  const dnsMarks = [ 'service_binding', 'fakeip' ];
  let dnsIndex = 0;
  for (let item in items) {
    const v = item.value, k = item.kind;
    if (k == 'dns_rule' && dnsIndex < length(dnsMarks)) item.extra.builtin = dnsMarks[dnsIndex++];
    if (k == 'route_rule') {
      const marker = route_marker(v);
      if (marker) item.extra.builtin = marker;
    }
    if (k == 'outbound') {
      item.id = lc(v.tag);
      if (item.id in [ 'direct', 'global' ]) item.extra.hidden = '1';
    }
    if (k == 'inbound' && v.type == 'tun') item.id = 'tun';
  }
  return items;
}

/**
 * @param {uci.cursor} uci
 * @param {string} owner
 * @param {object} doc
 */
function seed(uci, owner, doc) {
  const items = template_items(doc, owner == '@device');
  save_extras(uci, owner, items);
  return items;
}

export { ROOT, TEMPLATES, GROUPS, MEMBER_KEYS, SUBSCRIPTION_KEYS, group_extra, profile_file, load_document, has_service_listener, tailscale_directory, tailscale_base, state_path,
  match_endpoints, without_tag,
  array, read_items, save_extras, save_device_items, set_profile, seed, template_items, extension_keys };

// Reassemble the arrays owned by the editor. All other keys, including new
// core features, stay on the original object. Preserve absent sections.
/**
 * @param {SingBoxConfig} doc
 * @param {array} items
 * @param {boolean} device
 */
function assemble(doc, items, device) {
  /** @param {string} k */
  function entries(k) { return map(filter(items, (i) => i.kind == k), (i) => i.value); }
  /**
   * @param {object} obj
   * @param {string} name
   * @param {array} values
   */
  function put(obj, name, values) {
    if (length(values) || exists(obj, name)) obj[name] = values;
  }
  if (device) {
    const log = entries('log')[0];
    if (log) doc.log = log;
    put(doc, 'inbounds', entries('inbound'));
    const services = entries('service');
    if (length(services)) doc.services = services;
    else delete doc.services;
    for (let key in [ 'cache_file', 'clash_api' ]) {
      const v = entries(key)[0];
      if (v) {
        doc.experimental ??= {};
        doc.experimental[key] = v;
      }
    }
  } else {
    const dns = entries('dns')[0], route = entries('route')[0];
    if (dns || length(entries('dns_server')) || length(entries('dns_rule'))) {
      doc.dns = dns ?? {};
      put(doc.dns, 'servers', entries('dns_server'));
      put(doc.dns, 'rules', entries('dns_rule'));
    }
    if (route || length(entries('rule_set')) || length(entries('route_rule'))) {
      doc.route = route ?? {};
      put(doc.route, 'rule_set', entries('rule_set'));
      put(doc.route, 'rules', entries('route_rule'));
    }
    if (entries('ntp')[0]) doc.ntp = entries('ntp')[0];
    put(doc, 'http_clients', entries('http_client'));
    put(doc, 'outbounds', entries('outbound'));
    put(doc, 'endpoints', entries('endpoint'));
    put(doc, 'services', entries('profile_service'));
  }
  return doc;
}

export { assemble };
