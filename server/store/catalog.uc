'use strict';
import { update_references } from '../config/references.uc';

import * as fs from 'fs';
import { array, read_items, save_extras, save_device_items, seed, set_profile, match_endpoints,
  state_path, tailscale_directory, GROUPS, without_tag } from '../config/native.uc';
import { change_profile, change_inbounds, change_settings, check_dns_servers,
  check_clash_controller } from '../config/editor.uc';
import { profile_key, cache_key, require_ok } from './transaction.uc';
import { active_profile, profiles, document, cached, rewrite_listeners, validate } from '../config/model.uc';
import { validate_ntp } from '../config/ntp.uc';

/**
 * @typedef {object} ProfileMutation
 * @property {string} method
 * @property {string} [mode]
 * @property {string} [profile]
 * @property {string} [title]
 * @property {string} [scope]
 * @property {object} [changes]
 * @property {string} [content]
 * @property {array} [ops]
 */

/** @param {object} value */
function format(value) { return sprintf('%.J\n', value); }
/**
 * @param {uci.cursor} db
 * @param {string|null} name
 * @param {string|null} value
 */
export function check_title(db, name, value) {
  if (type(value) != 'string') die('invalid_title');
  const title = trim(value);
  require_ok(length(title) && length(value) <= 128 && !match(value, /[\r\n]/), 'invalid_title');
  for (let id, row in profiles(db))
    require_ok(id === name || row.title !== title, 'exists');
  return title;
};

/**
 * @param {uci.cursor} db
 * @param {object} data
 */
export function list_profiles(db, data) {
  const list = [];
  for (let name, rec in profiles(db)) {
    const doc = document(data[profile_key(name)]);
    const rows = read_items(db, name, doc);
    push(list, { name, type: rec.type, title: rec.title, summary: {
      rules: length(array(doc.route?.rules)),
      nodes: length(filter(rows, (r) => r.kind == 'outbound' && !(r.value.type in GROUPS) && r.value.type != 'direct')),
      subscriptions: length(filter(rows, (r) => r.extra.subscription?.enabled))
    } });
  }
  return { profile: db.get('hako', 'main', 'profile'), profiles: list };
};

/** @param {string|null} text */
function parse(text) {
  require_ok(type(text) == 'string' && length(text) <= 1048576, 'invalid_file');
  const doc = document(text);
  for (let key in ['dns', 'route', 'log', 'experimental', 'ntp'])
    if (key in doc) require_ok(type(doc[key]) == 'object', 'invalid_file');
  for (let a in [doc.outbounds, doc.inbounds, doc.services, doc.endpoints, doc.http_clients,
    doc.route?.rules, doc.route?.rule_set, doc.dns?.servers, doc.dns?.rules])
    if (a != null) require_ok(type(a) == 'array' && !length(filter(a, v => type(v) != 'object')), 'invalid_file');
  if (doc.ntp) validate_ntp(doc.ntp);
  return doc;
}

/** @param {uci.cursor} db */
function new_name(db) {
  const name = 'p_' + substr(trim(fs.readfile('/proc/sys/kernel/random/uuid') ?? die('storage_error')), 0, 8);
  require_ok(!db.get('hako', 'profile_' + name), 'exists');
  return name;
}

/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {{title: string, method: string, source: string, content: string, url: string, interval: string}} req
 * @param {string} app
 */
export function create(db, data, req, app) {
  const name = new_name(db);
  const title = check_title(db, null, req.title);
  const copy = req.method == 'profile_copy';
  const text = copy ? data[profile_key(req.source)] :
    req.method == 'profile_create' ? fs.readfile(app + '/template/default.json') : req.content;
  const doc = parse(text);
  set_profile(db, name, title, req.method == 'remote' ? req : null);
  if (req.method == 'profile_create') seed(db, name, doc);
  if (copy) {
    const rows = read_items(db, req.source, doc);
    for (let item in rows) {
      if (item.kind == 'endpoint' && item.value.type == 'tailscale' &&
          state_path(item.value.state_directory) == state_path(tailscale_directory(req.source, item.id)))
        item.value.state_directory = tailscale_directory(name, item.id);
      const record = cached(data, req.source, item);
      if (record?.active) data[cache_key(name, item.id)] = format({ ...record, pending: null });
    }
    save_extras(db, name, rows);
  }
  data[profile_key(name)] = copy ? format(doc) : text;
  validate(db, data, name, false);
  return name;
};

/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {string} name
 * @param {object} original
 * @param {object} site
 * @param {string|null} text
 */
function raw_profile(db, data, name, original, site, text) {
  const next = parse(text);
  const old = read_items(db, name, original), rows = read_items(db, name, next);
  match_endpoints(old, rows);
  const local = db.get('hako', 'main', 'profile') === name ? read_items(db, '@device', site) : [];
  // Only a unique tag-only edit may inherit another row's ID and extensions.
  // Never associate two indistinguishable rows by position.
  const named = ['dns_server','http_client','outbound','rule_set'];
  const oldKeys = {}, newKeys = {};
  for (let row in old) oldKeys[row.kind + '/' + row.value.tag] = true;
  for (let row in rows) newKeys[row.kind + '/' + row.value.tag] = true;
  const missing = filter(old, r => r.kind in named && !newKeys[r.kind + '/' + r.value.tag]);
  const added = filter(rows, r => r.kind in named && !oldKeys[r.kind + '/' + r.value.tag]);
  for (let prior in missing) {
    if (prior.kind == 'outbound' && prior.id in ['direct','global']) die('请保留内置出站');
    const signature = without_tag(prior.value);
    /** @param {{kind: string, id: string, value: object, extra: object}} row */
    const same = row => row.kind == prior.kind && without_tag(row.value) === signature;
    const matches = filter(added, same);
    if (length(matches) == 1 && length(filter(missing, same)) == 1) {
      matches[0].id = prior.id;
      matches[0].extra = prior.extra;
    } else if (length(matches) && length(prior.extra)) die('无法确认条目身份，请在表单中单独改名');
  }
  check_dns_servers(old, rows);
  for (let row in old) {
    const kept = filter(rows, i => i.id == row.id && i.kind == row.kind)[0];
    if (row.extra.subscription?.policy_path && (!kept || !(kept.value.type in GROUPS))) die('请先解除策略组订阅再删除或改名');
    if (row.id in ['direct', 'global'] && row.kind == 'outbound' && !kept) die('请保留内置出站');
  }
  const before = format(next);
  update_references(old, rows, local);
  save_extras(db, name, rows);
  data[profile_key(name)] = before === format(next) ? text : format(next);
}

/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {string} name
 */
function remove(db, data, name) {
  require_ok(db.get('hako', 'main', 'profile') != name, 'in_use');
  const last = fs.stat('recovery.json') ? document(fs.readfile('recovery.json')).good : null;
  if (db.get('hako', 'main', 'enabled') == '1' && last?.profile == name) die('in_use');
  save_extras(db, name, []);
  db.delete('hako', 'profile_' + name);
  delete data[profile_key(name)];
  for (let key in keys(data)) if (index(key, 's.' + name + '.') == 0) delete data[key];
}

// Source identity is changed on every enable/disable or URL/UA change.
// A previous response cannot become current again after an A -> B -> A edit.
/**
 * @param {uci.cursor} db
 * @param {object} data
 * @param {string} name
 * @param {array} old
 * @param {array} next
 */
function reconcile_sources(db, data, name, old, next) {
  const changed = [];
  for (let item in next) {
    const sub = item.extra.subscription;
    if (!sub?.policy_path) continue;
    const previous = filter(old, v => v.id === item.id && v.kind == 'outbound')[0];
    const was = previous?.extra.subscription;
    const key = cache_key(name, item.id);
    const interval = sub.update_interval;
    if (sub.enabled && (type(interval) != 'string' || !match(interval, /^(0|[0-9]+([.][0-9]+)?[hmsd])$/))) die('订阅更新间隔无效');
    const cache = cached(data, name, item);
    if (!cache || was?.enabled !== sub.enabled || item.extra.enabled !== previous?.extra.enabled) {
      const record = {
        url: sub.policy_path, agent: sub.user_agent ?? '', epoch: trim(fs.readfile('/proc/sys/kernel/random/uuid') ?? die('storage_error')),
        active: cache?.active
      };
      data[key] = format(record);
      if (sub.enabled && item.extra.enabled != '0' && !record.active) push(changed, item.id);
    }
  }
  for (let item in old)
    if (item.extra.subscription?.policy_path && !length(filter(next, v => v.id == item.id && v.extra.subscription?.policy_path)))
      delete data[cache_key(name, item.id)];
  return changed;
}

// Both document and form editors stage in memory. No file is published until
// the complete affected set (including shared device references) is valid.
/**
 * @param {uci.cursor} db
 * @param {{device: string}} data
 * @param {ProfileMutation} request
 * @param {string} app
 * @param {{revision: string}} current
 */
export function modify(db, data, request, app, current) {
  const active = active_profile(db);
  const method = request.method;
  if (method == 'mode_set') {
    const profile = document(data[profile_key(active)]);
    const api = document(data.device).experimental?.clash_api;
    const rules = [ ...(profile.route?.rules ?? []), ...(profile.dns?.rules ?? []) ];
    const allowed = [api?.default_mode || 'Rule', ...map(rules, rule => rule.clash_mode)];
    const mode = request.mode;
    require_ok(type(mode) == 'string' && mode && mode in allowed && !match(mode, /[\r\n]/), 'invalid_field:mode');
    require_ok(db.set('hako', 'main', 'mode', mode));
    return { name: active, runtime: true };
  }
  if (method in ['profile_create','profile_import','profile_copy','remote'])
    return { name: create(db, data, request, app), runtime: false };
  const name = request.profile || active, key = profile_key(name), section = 'profile_' + name;
  require_ok(data[key] && db.get('hako', section), 'not_found');
  const remote = db.get('hako', section, 'type') == 'remote';
  let runtime = false, downloads = [], row, edited;
  if (method == 'profile_delete') remove(db, data, name);
  else if (method == 'profile_rename') db.set('hako', section, 'title', check_title(db, name, request.title));
  else if (method == 'profile_use') {
    validate(db, data, name, false);
    db.set('hako', 'main', 'profile', name);
    runtime = active != name;
  } else if (method == 'config_save') {
    const scope = request.scope;
    if (scope == 'settings') {
      change_settings(db, request.changes);
      return { name, runtime: !!request.changes?.router };
    }
    const originalDevice = data.device;
    const site = document(data.device), doc = document(data[key]);
    const beforeSite = format(site), before = format(doc);
    if (scope == 'inbound' || scope == 'device') {
      const old = filter(read_items(db, '@device', site), i => i.kind == 'inbound');
      if (scope == 'device') {
        const next = parse(request.content);
        for (let k in next) require_ok(k in ['log','inbounds','services','experimental'], 'invalid_scope');
        for (let key in next.experimental ?? {}) require_ok(key in ['clash_api','cache_file'], 'invalid_scope');
        for (let entry in next.services ?? []) require_ok(entry.type == 'api', 'invalid_scope');
        check_clash_controller(next.experimental?.clash_api?.external_controller);
        save_device_items(db, site, next);
        rewrite_listeners(db, data, old, next);
        data.device = format(next);
      } else {
        change_inbounds(db, active, site, request, current.revision);
        rewrite_listeners(db, data, old, site);
        if (beforeSite != format(site)) data.device = format(site);
      }
      runtime = true;
    } else if (scope == 'raw') {
      require_ok(!remote, 'read_only');
      raw_profile(db, data, name, doc, site, request.content);
      if (format(site) != beforeSite) data.device = format(site);
      runtime = name == active;
    } else {
      require_ok(scope == 'profile' && active == name, 'invalid_scope');
      const ops = [];
      for (let op in request.ops) {
        if (op.kind == 'profile' && op.action == 'set' && op.id == name)
          db.set('hako', section, 'title', check_title(db, name, op.value?.title));
        else push(ops, op);
      }
      if (length(ops)) {
        const result = change_profile(db, name, doc, site, { ...request, ops }, current.revision);
        if (doc.ntp) validate_ntp(doc.ntp);
        const updated = format(doc), device = format(site);
        if (updated != before) data[key] = updated;
        if (device != beforeSite) data.device = device;
        if (result.row) {
          if (length(request.ops) == 1) row = result.row;
          // The native documents have already been serialized. Validate the
          // exact same rows, including detour and resolver references.
          edited = { profile: doc, device: site, rows: result.source, local: result.local };
        } else downloads = reconcile_sources(db, data, name, result.previous, result.source);
        runtime = updated != before || device != beforeSite ||
          length(filter(ops, op => op.extra != null || op.action != 'set')) > 0;
      }
    }
    if (data.device != null && (scope in ['inbound','device'] || data.device !== originalDevice)) {
      for (let other in profiles(db)) validate(db, data, other, false, other == name ? edited : null);
    } else validate(db, data, name, false, edited);
  } else die('invalid_request');
  return { name, runtime, downloads, row };
};
