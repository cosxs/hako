'use strict';
import { update_references } from './references.uc';

import { read_items, array, GROUPS, tailscale_base } from './native.uc';
import { item_view, settings, default_dns_rules } from './editor.uc';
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
 * @param {object} data
 * @param {string} name
 * @param {boolean} pending
 */
function documents(db, data, name, pending) {
  const remote = data[cache_key(name, '_remote')];
  const staged = pending && remote && db.get('hako','profile_' + name,'type') == 'remote' ? document(remote).pending : null;
  const profile = document(staged?.text ?? data[profile_key(name)]);
  return { profile, rows: read_items(db, name, profile) };
}

/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {string} name
 * @param {{profile: object, rows: array}} inputs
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
  return render(db, name, inputs.profile, { sources, draft, quiet: true, rows: inputs.rows });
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
  const tags = { inbound: {}, origin: {}, endpoint: {}, dns_server: {}, outbound: {}, group: {}, http_client: {}, rule_set: {} };
  for (let item in rows) {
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
  update_references([], rows, visit);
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
  const items = map(array(inputs.rows), item_view);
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
    name, revision: current.revision, desired_generation: current.desired_generation, items,
    readonly: db.get('hako', 'profile_' + name, 'type') == 'remote',
    title: db.get('hako', 'profile_' + name, 'title'), settings: settings(db), groups: report,
    mode: db.get('hako', 'profile_' + name, 'mode') ?? '', tailscale_base: tailscale_base(name), subscription_endpoints
  };
};

/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {string} name
 * @param {string} kind
 */
export function defaults(db, data, name, kind) {
  require_ok(kind == 'dns_rule', 'invalid_scope');
  const current = read_items(db, name, document(data[profile_key(name)]));
  return map(default_dns_rules(current), item_view);
};
