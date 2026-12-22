// Native profile storage. The device fragment and the profile are independent
// documents. Only UI state, identities and provider settings belong in UCI.
'use strict';
import { readfile, writefile, rename, unlink, stat, mkdir, chmod } from 'fs';
import { valid_name } from 'hako.profile';

const ROOT = getenv('HAKO_ROOT') || '/etc/hako';
const TEMPLATES = getenv('HAKO_TEMPLATE_DIR') || '/usr/share/hako/template';
const DEVICE_FILE = ROOT + '/sing-box.json';
const PROFILES = ROOT + '/profiles';
const EXTRA = [ 'policy_path', 'include_other_group',
  'include_all_proxies', 'policy_regex_filter', 'update_interval', 'user_agent',
  'external_policy_name_prefix', 'last_update', 'last_error' ];
const GROUPS = [ 'selector', 'urltest' ];

function array(v) {
  return type(v) == 'array' ? v : (v == null || v === '' ? [] : [v]);
}

// An omitted or zero port would make sing-box allocate a temporary port.
function has_api_listener(v) {
  return type(v.listen) == 'string' && length(trim(v.listen)) &&
    type(v.listen_port) == 'int' && v.listen_port >= 1 && v.listen_port <= 65535;
}

function profile_file(id) {
  if (!valid_name(id)) die('配置标识无效');
  return `${PROFILES}/${id}.json`;
}

function load_document(path) {
  let data;
  try { data = json(readfile(path)); } catch (e) {}
  if (type(data) != 'object') die(`无法读取 JSON 对象 ${path}`);
  return data;
}

function ensure_dir(path) {
  if (!stat(path) && !mkdir(path, 0700)) die(`无法创建 ${path}`);
}

function replace_file(path, data) {
  const tmp = path + '.new';
  if (writefile(tmp, data) == length(data) && chmod(tmp, 0600) && rename(tmp, path))
    return;
  unlink(tmp);
  die(`无法写入 ${path}`);
}

// A compact local identity, never used for authentication. Duplicate rules
// are disambiguated by occurrence. A reordered rule takes its metadata along.
function fingerprint(text) {
  let n = 5381;
  for (let i = 0; i < length(text); i++)
    n = ((n * 33) ^ ord(text, i)) & 0xffffffff;
  return sprintf('%08x', n);
}

function canonical(v) {
  if (type(v) == 'array') return map(v, canonical);
  if (type(v) != 'object') return v;
  const result = {};
  for (let k in sort(keys(v))) result[k] = canonical(v[k]);
  return result;
}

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

function extension_keys(kind) {
  const fields = [ 'builtin', 'hidden' ];
  if (kind in [ 'inbound', 'dns_rule', 'route_rule', 'dns_server', 'outbound', 'http_client', 'rule_set', 'service' ])
    push(fields, 'enabled');
  if (kind == 'outbound') push(fields, ...EXTRA);
  return fields;
}

function extensions(uci, owner) {
  const result = {};
  uci.foreach('hako', 'extension', (s) => {
    if (s.owner == owner) result[s.key] = s;
  });
  return result;
}

function read_items(uci, owner, doc) {
  const items = [], counts = {}, records = uci ? extensions(uci, owner) : {};
  // An edited rule may still own its former content-derived ID when the
  // original rule is added a second time. Never give two rows that same ID.
  const used = {}, reserved = {};
  for (let key, record in records)
    if (record.id) reserved[record.id] = true;
  function add(kind, value) {
    if (value == null) return;
    if (type(value) != 'object') die(`${kind} 必须是对象`);
    const key = identity(kind, value, counts);
    const ext = records[key];
    const extra = {};
    for (let k in extension_keys(kind))
      if (ext?.[k] != null) extra[k] = ext[k];
    let id = ext?.id || key;
    if (used[id] || (!ext?.id && reserved[id])) {
      let n = 0;
      id = key;
      while (used[id] || reserved[id]) id = key + '_' + (++n);
    }
    used[id] = true;
    if (kind == 'route_rule' && extra.builtin in [ 'cn_site', 'cn_ip', 'private', 'reject_dot', 'reject_quic' ])
      delete extra.builtin;
    push(items, { kind, value, id, extra });
  }
  if (owner == '@device') {
    add('log', doc.log);
    for (let v in doc.inbounds ?? []) add('inbound', v);
    for (let v in doc.services ?? []) if (v.type == 'api') add('service', v);
    for (let k in [ 'cache_file', 'clash_api' ]) add(k, doc.experimental?.[k]);
  } else {
    add('dns', doc.dns);
    for (let v in doc.dns?.servers ?? []) add('dns_server', v);
    for (let v in doc.dns?.rules ?? []) add('dns_rule', v);
    add('ntp', doc.ntp);
    for (let v in doc.http_clients ?? []) add('http_client', v);
    for (let v in doc.outbounds ?? []) add('outbound', v);
    add('route', doc.route);
    for (let v in doc.route?.rule_set ?? []) add('rule_set', v);
    for (let v in doc.route?.rules ?? []) add('route_rule', v);
  }
  return items;
}

// Store only non-native properties. An item's id survives tag edits, so
// subscriber cache names and bindings never depend on a display name.
function save_extras(uci, owner, items) {
  const remove = [];
  uci.foreach('hako', 'extension', (s) => {
    if (s.owner == owner) push(remove, s['.name']);
  });
  for (let id in remove) uci.delete('hako', id);
  const counts = {};
  for (let item in items) {
    const key = identity(item.kind, item.value, counts);
    const extra = {};
    for (let k in extension_keys(item.kind)) {
      const v = item.extra?.[k];
      if (v == null || v === '' || (type(v) == 'array' && !length(v))) continue;
      if (k == 'enabled' && v != '0') continue;
      extra[k] = v;
    }
    if (!length(keys(extra)) && item.id == key) continue;
    const id = uci.add('hako', 'extension');
    if (!id) die('无法创建扩展记录');
    for (let k, v in { owner, key, id: item.id, ...extra })
      if (!uci.set('hako', id, k, v)) die(`无法保存扩展 ${k}`);
  }
}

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
function route_marker(rule) {
  if (rule.action == 'sniff') return 'sniff';
  if (rule.action == 'hijack-dns') return 'hijack_dns';
  if (rule.clash_mode in [ 'Direct', 'Global' ]) return 'mode_' + lc(rule.clash_mode);
}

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

function seed(uci, owner, doc) {
  const items = template_items(doc, owner == '@device');
  save_extras(uci, owner, items);
  return items;
}

export { ROOT, DEVICE_FILE, PROFILES, TEMPLATES, GROUPS, profile_file, load_document, has_api_listener,
  ensure_dir, replace_file, array, fingerprint, read_items, save_extras, set_profile, seed, template_items, extension_keys };

// Reassemble the arrays owned by the editor. All other keys, including new
// core features, stay on the original object. Preserve absent sections.
function assemble(doc, items, device) {
  function entries(k) { return map(filter(items, (i) => i.kind == k), (i) => i.value); }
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
  }
  return doc;
}

export { assemble };
