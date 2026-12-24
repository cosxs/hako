'use strict';
import { update_references } from './references.uc';

import { read_items, array, GROUPS, assemble, save_extras, tailscale_base } from './native.uc';
import { item_view, settings, template_rules } from './editor.uc';
import { render } from './render.uc';
import { profile_key, cache_key, require_ok } from '../store/transaction.uc';

/**
 * @param {string|null} raw
 * @returns {object}
 */
export function document(raw) {
  if (raw == null) die('document_invalid');
  let doc;
  try { doc = json(raw); } catch (e) { die('document_invalid'); }
  if (type(doc) != 'object') die('document_invalid');
  return doc;
};

/**
 * @param {uci.cursor} db
 * @returns {string}
 */
export function active_profile(db) {
  const name = db.get('hako', 'main', 'profile');
  if (type(name) != 'string' || !length(name)) die('settings_invalid');
  return name;
};

/** @param {uci.cursor} db */
export function profiles(db) {
  const result = {};
  db.foreach('hako', 'profile', (s) => {
    const section = s['.name'];
    if (type(section) != 'string') die('invalid_scope');
    const id = substr(section, 8);
    profile_key(id);
    result[id] = s;
  });
  return result;
};

/**
 * @param {object} data
 * @param {string} name
 * @param {{kind: string, id: string, value: object, extra: object}} group
 */
export function cached(data, name, group) {
  const sub = group.extra.subscription;
  if (!sub?.policy_path) return null;
  const raw = data[cache_key(name, group.id)];
  if (!raw) return null;
  const record = document(raw);
  if (record.url !== sub.policy_path || record.agent !== (sub.user_agent ?? '')) return null;
  return record;
};

// Read from one immutable input set. The renderer mutates only these copies.
/**
 * @param {uci.cursor} db
 * @param {{device: string}} data
 * @param {string} name
 * @param {boolean} pending
 */
function documents(db, data, name, pending) {
  const remote = data[cache_key(name, '_remote')];
  const staged = pending && remote && db.get('hako','profile_' + name,'type') == 'remote' ? document(remote).pending : null;
  const profile = document(staged?.text ?? data[profile_key(name)]), device = document(data.device);
  return { profile, device, rows: read_items(db, name, profile), local: read_items(db, '@device', device) };
}

/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {string} name
 * @param {{profile: object, device: object, rows: array, local: array}} inputs
 * @param {boolean} pending
 * @param {{source: string}} [draft]
 */
function build(db, data, name, inputs, pending, draft) {
  const sources = {};
  for (let item in inputs.rows) {
    if (!item.extra.subscription?.enabled || item.extra.enabled == '0') {
      if (draft?.source !== item.id) continue;
    }
    const record = cached(data, name, item);
    const source = (pending && record?.pending) || record?.active;
    if (source?.doc) sources[item.id] = source.doc;
  }
  return render(db, name, inputs.profile, inputs.device,
    { sources, draft, quiet: true, rows: inputs.rows, local: inputs.local });
}

/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {string} name
 * @param {boolean} pending
 * @param {object} [draft]
 */
export function compile(db, data, name, pending, draft) {
  return build(db, data, name, documents(db, data, name, pending), pending, draft);
};

/** @param {array} items */
function check_names(items) {
  const seen = {};
  for (let item in items) {
    const tag = item.value.tag;
    if (!tag) continue;
    const key = (item.kind == 'endpoint' ? 'outbound' : item.kind) + '/' + tag;
    if (exists(seen, key)) die('重复的标签 ' + tag);
    seen[key] = true;
  }
}

// One typed traversal serves both deletion previews and final validation.
// Origin rules accept endpoints, but an ordinary outbound cannot replace one.
/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {string} name
 * @param {{config: object}} result
 * @param {boolean} strict
 */
export function references(db, data, name, result, strict) {
  const config = result.config;
  const rows = read_items(null, name, config, true);
  const local = read_items(null, '@device', config, true);
  const tags = { inbound: {}, origin: {}, endpoint: {}, dns_server: {}, outbound: {}, group: {}, http_client: {}, rule_set: {} };
  for (let item in [...rows, ...local]) {
    const tag = item.value.tag;
    if (!tag || !tags[item.kind]) continue;
    tags[item.kind][tag] = true;
    if (item.kind in ['inbound','endpoint']) tags.origin[tag] = true;
    if (item.kind == 'endpoint') tags.outbound[tag] = true;
    if (item.kind == 'outbound' && item.value.type in GROUPS) tags.group[tag] = true;
  }
  const refs = [];
  /**
   * @param {{kind: string, id: string, value: object, extra: object}} item
   * @param {string} field
   * @param {string} kind
   * @param {string} tag
   */
  function visit(item, field, kind, tag) {
    if (!tag || type(tag) != 'string') return;
    const valid = tag in tags[kind];
    const source = item.value.tag || item.kind;
    if (!strict) push(refs, { profile: name, source, field, kind, tag, valid });
    if (strict && !valid) die(source + ' 的 ' + field + ' 引用了不可用的 ' + tag);
  }
  update_references([], rows, local, visit);
  if (strict) return refs;
  // Dynamic group links exist only in UCI. The rendered graph already
  // includes explicit members and subscription nodes.
  for (let item in read_items(db, name, document(data[profile_key(name)]))) {
    for (let tag in array(item.extra.members?.include_other_group))
      if (item.extra.enabled != '0') push(refs, { profile: name, source: item.value.tag, field: 'include_other_group', kind: 'group', tag });
  }
  return refs;
};

/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {string} name
 * @param {boolean} pending
 * @param {object} [edited]
 */
export function validate(db, data, name, pending, edited) {
  const inputs = edited ?? documents(db, data, name, pending);
  check_names(inputs.rows);
  check_names(inputs.local);
  const result = build(db, data, name, inputs, pending);
  if (length(result.issues)) die(result.issues[0]);
  references(db, data, name, result, true);
  return result;
};

/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {string} name
 * @param {{revision: string, desired_generation: integer}} current
 */
export function snapshot(db, data, name, current) {
  const inputs = documents(db, data, name, false);
  const rows = array(inputs.rows), local = array(inputs.local);
  const ntp = filter(rows, (i) => i.kind == 'ntp');
  const items = map([...ntp, ...filter(rows, (i) => i.kind != 'ntp'),
    ...filter(local, (i) => i.kind != 'inbound')], item_view);
  const inbounds = map(filter(local, (i) => i.kind == 'inbound'), item_view);
  for (let item in items) {
    if (!item.extra.subscription?.policy_path) continue;
    const record = cached(data, name, item);
    item.extra.last_update = '' + (record?.active?.time ?? 0);
  }
  // Project editable values before the renderer expands members and UIDs.
  const report = build(db, data, name, inputs, false).report;
  const subscription_endpoints = [];
  for (let id, list in report.nodes)
    for (let node in list)
      if (node.endpoint) push(subscription_endpoints, { source: id, tag: node.tag, type: node.endpoint, ...(node.peers ? { peers: node.peers } : {}) });
  return {
    name, revision: current.revision, desired_generation: current.desired_generation, items, inbounds,
    readonly: db.get('hako', 'profile_' + name, 'type') == 'remote',
    title: db.get('hako', 'profile_' + name, 'title'), settings: settings(db), groups: report,
    mode: db.get('hako', 'main', 'mode') ?? '', tailscale_base: tailscale_base(name),
    inbound_tags: map(filter(inbounds, (i) => i.value.tag), (i) => i.value.tag), subscription_endpoints
  };
};

/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {string} name
 * @param {string} kind
 */
export function defaults(db, data, name, kind) {
  require_ok(kind in ['dns_rule', 'route_rule'], 'invalid_scope');
  const current = kind == 'dns_rule' ? read_items(db, name, document(data[profile_key(name)])) : [];
  return map(template_rules(kind, current), item_view);
};

// A shared inbound rename affects every document and the API listener.
/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {array} before
 * @param {object} after
 */
export function rewrite_listeners(db, data, before, after) {
  const local = read_items(db, '@device', after);
  // Process the shared listeners once, avoiding a second rename in a swap.
  update_references(before, [], local);
  assemble(after, local, true);
  save_extras(db, '@device', local);
  for (let name in profiles(db)) {
    const key = profile_key(name), profile = document(data[key]);
    const rows = read_items(db, name, profile);
    const original = sprintf('%J', profile);
    const links = map(local, (i) => ({ ...i, value: { type: i.value.type, tag: i.value.tag } }));
    update_references(before, rows, links);
    if (original === sprintf('%J', profile)) continue;
    require_ok(db.get('hako', 'profile_' + name, 'type') != 'remote', 'remote_reference');
    data[key] = sprintf('%.J\n', profile);
    save_extras(db, name, rows);
  }
};
