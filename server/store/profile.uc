'use strict';

import * as fs from 'fs';
import { instance, checked_plan } from '../core/process.uc';
import { cursor } from 'uci';
import { ROOT, seed, read_items, set_profile } from '../config/native.uc';
import { sha256 } from 'digest';
import { settings as editor_settings } from '../config/editor.uc';
import { commit, contents, hashes, read_settings, open_store, require_ok, profile_key } from './transaction.uc';
import { active_profile, compile, defaults, document, profiles, references, snapshot } from '../config/model.uc';
import { list_profiles, modify } from './catalog.uc';
import { sources, fetch_source, check_source, publish_source, settle_source } from '../subscription/sources.uc';

const initial = "config hako 'main'\n\toption enabled '0'\n\toption profile 'default'\n";
// The shared native editor uses a UCI package named hako. Its cursor, delta
// directory and module search path are all private to the current job.
/**
 * @param {string} job
 * @param {string} raw
 */
export function settings(job, raw) {
  require_ok(fs.mkdir(job + '/delta', 0700));
  require_ok(fs.writefile(job + '/hako', raw) === length(raw));
  const db = cursor(job, job + '/delta') ?? die('settings_invalid');
  require_ok(db.load('hako') && db.get('hako', 'main', 'profile'), 'settings_invalid');
  return db;
};

/**
 * @param {uci.cursor} db
 * @param {string} job
 */
function serialize(db, job) {
  require_ok(db.commit('hako'));
  const raw = fs.readfile(job + '/hako');
  require_ok(raw && length(raw) <= 1048576);
  return raw;
}

/**
 * @param {{revision: string, desired_generation: integer}} current
 * @param {object} data
 */
function result(current, data) {
  return { revision: current.revision, desired_generation: current.desired_generation, ...data };
}

/**
 * @param {uci.cursor} db
 * @param {{device: string}} data
 * @param {object} current
 * @param {{method: string, device: boolean, kind: string, tag: string, inbound_id: string, draft: string}} req
 * @param {string} name
 */
function query(db, data, current, req, name) {
  const method = req.method;
  if (method == 'profile_list') return result(current, list_profiles(db, data));
  const key = profile_key(name);
  require_ok(data[key], 'not_found');
  if (method == 'config_runtime') {
    const active = instance() ?? die('not_running');
    const good = document(fs.readfile(ROOT + '/recovery.json')).good;
    require_ok(active.pid && good?.id === active.id && good.profile === name, 'not_running');
    // Export the running generation, which can differ from the latest edit.
    return { content: sprintf('%.J\n', checked_plan(active.id)), generation: good.generation };
  }
  if (method == 'profile_export')
    return result(current, { content: req.device ? data.device : data[key] });
  if (method == 'config_defaults') return { items: defaults(db, data, name, req.kind) };
  if (method == 'config_references') {
    const refs = [];
    for (let owner in profiles(db)) {
      const generated = compile(db, data, owner, false);
      for (let link in references(db, data, owner, generated, false))
        if ((!req.tag || link.tag == req.tag) && (!req.kind || link.kind == req.kind)) push(refs, link);
    }
    if (req.inbound_id) {
      const row = filter(read_items(db, '@device', document(data.device)), v => v.kind == 'inbound' && v.id == req.inbound_id)[0];
      require_ok(row, 'not_found');
      return { users: uniq(map(filter(refs, r => r.kind in ['inbound','origin'] && r.tag == row.value.tag),
        r => r.profile + ' · ' + r.source + ' · ' + r.field)) };
    }
    return { references: refs };
  }
  const generated = compile(db, data, name, false, req.draft ? document(req.draft) : null);
  if (method == 'group_state') return generated.report;
  if (method == 'config_preview')
    return result(current, { content: sprintf('%.J\n', generated.config), warnings: join('\n', generated.issues) });
  die('invalid_request');
}

/**
 * @param {string} kind
 * @param {string} root
 * @param {string} app
 * @param {string} job
 * @param {{action: string, desired_generation: integer, revision: string, profile: string, scope: string}} req
 */
function execute(kind, root, app, job, req) {
  require_ok(ROOT === root, 'invalid_scope');
  const tx = open_store(root);
  let current = tx.current;
  // The in-memory queue can only reject early. This locked check covers
  // changes committed since the request was queued, before parsing any UCI.
  if (kind == 'save') {
    if (!current) return { error: 'revision_conflict' };
    if (req.revision !== current.revision)
      return result(current, { enabled: current.enabled, error: 'revision_conflict' });
  }
  // Stop is a control operation, independent of the health of the documents.
  // Do not acknowledge unvalidated external changes to any other file.
  if (kind == 'control' && req.action == 'stop' && current) {
    if (req.desired_generation && req.desired_generation !== current.desired_generation)
      return result(current, { error: 'revision_conflict' });
    const raw = read_settings(tx);
    const db = settings(job, raw);
    const changed = current.enabled || db.get('hako', 'main', 'enabled') != '0';
    if (changed) {
      require_ok(db.set('hako', 'main', 'enabled', '0'));
      const text = serialize(db, job);
      current = commit(tx, { settings: raw }, { settings: text }, current.desired_generation + 1,
        { ...current.hashes, settings: sha256(text) }, false);
    }
    return result(current, { saved: true, enabled: false, changed: changed ? ['main/enabled'] : [] });
  }
  const existing = kind == 'audit' && current ? null : contents(tx);
  const digest = current ? hashes(tx, existing) : null;
  const external = current && sprintf('%J', current.hashes) != sprintf('%J', digest);
  if (kind == 'audit' && current && !external && current.revision === req.revision)
    return result(current, { unchanged: true });

  const data = existing ?? contents(tx);
  if (!current) {
    for (let key, bytes in data) require_ok(bytes == null, 'unmanaged_data');
    data.profile = fs.readfile(app + '/template/default.json');
    data.device = fs.readfile(app + '/template/sing-box.json');
    data.settings = initial;
  }
  const db = settings(job, data.settings);
  const active = active_profile(db);
  const enabled = db.get('hako', 'main', 'enabled') == '1';
  const name = req.profile || active;
  if (!current) {
    set_profile(db, 'default', '默认配置');
    db.set('hako', 'logs', 'hako');
    db.set('hako', 'logs', 'auto_clean', '1');
    db.set('hako', 'logs', 'retention_days', '7');
    seed(db, 'default', document(data.profile));
    seed(db, '@device', document(data.device));
    db.set('hako', 'router', 'hako');
    db.set('hako', 'router', 'proxy', '1');
    db.set('hako', 'router', 'dns', '1');
    db.set('hako', 'router', 'bypass_user', ['dnsmasq']);
    const raw = serialize(db, job);
    current = commit(tx, data, { ...data, settings: raw }, 1, null, enabled);
    data.settings = raw;
  } else if (external) {
    // Only a snapshot rebuild or audit may accept external edits.
    if (!(kind in ['snapshot','audit'])) return result(current, { error: 'revision_conflict' });
    document(data[profile_key(active)]);
    document(data.device);
    current = commit(tx, data, {}, current.desired_generation + 1, digest, enabled);
  }
  require_ok(db.get('hako', 'profile_' + active), 'settings_invalid');

  if (kind in ['snapshot','audit','query','fetch','verify','due']) {
    tx.lock.close();
    if (kind == 'query') return query(db, data, current, req, name);
    if (kind == 'verify') return check_source(db, data, req, job, app, current);
    if (kind == 'fetch') return fetch_source(db, data, req, job);
    if (kind == 'due') {
      const due = [];
      for (let source in sources(db, data)) {
        if (!source.pending && !(enabled && source.interval && time() >= source.last + source.interval)) continue;
        push(due, { profile: source.profile, id: source.id, generation: current.desired_generation, pending: source.pending });
      }
      return { due };
    }
    const view = snapshot(db, data, active, current);
    return result(current, { enabled, count: length(view.items), snapshot: view });
  }

  const previous_revision = current.revision;
  if (kind == 'control') {
    if (req.desired_generation !== current.desired_generation)
      return result(current, { enabled, error: 'revision_conflict' });
    const start = req.action == 'start';
    if (start !== enabled) {
      require_ok(db.set('hako', 'main', 'enabled', start ? '1' : '0'));
      current = commit(tx, data, { settings: serialize(db, job) }, current.desired_generation + 1, null, start);
    }
    return result(current, { enabled: start, saved: true, previous_revision, changed: start === enabled ? [] : ['main/enabled'] });
  }

  const next = { ...data };
  const edit = kind == 'publish' ? publish_source(db, next, req, app, job, current) :
    kind == 'settle' ? settle_source(db, next, req) : modify(db, next, req, app);
  if (edit.recheck) return edit;
  if (length(keys(db.changes('hako') ?? {}))) next.settings = serialize(db, job);
  const changes = {};
  // Replace native files before UCI. The durable marker is always last.
  for (let key in sort(uniq([...keys(data), ...keys(next)]))) {
    if (data[key] === next[key]) continue;
    const bytes = next[key] ?? null;
    require_ok(bytes == null || (type(bytes) == 'string' && length(bytes) <= 3145728), 'invalid_file');
    changes[key] = bytes;
  }
  const changed = keys(changes);
  if (length(changed))
    current = commit(tx, data, changes, current.desired_generation + (edit.runtime ? 1 : 0), null, enabled, edit.preserve);
  const reply = result(current, { enabled, saved: true, changed, ...edit });
  if (kind == 'save' && req.scope == 'settings')
    reply.settings = editor_settings(db);
  return reply;
}

/**
 * @param {string} kind
 * @param {string} root
 * @param {string} app
 * @param {string} job
 * @param {object} request
 */
export function run_store(kind, root, app, job, request) {
  try {
    return execute(kind, root, app, job, request);
  } catch (e) {
    const msg = '' + e;
    if (index(msg, 'invalid_field:') == 0)
      return { error: 'invalid_field', field: substr(msg, 14) };
    if (match(msg, /^[a-z_]+$/)) return { error: msg };
    // No raw exception context, downloaded body, URL or key in diagnostics.
    if (type(e) == 'object' && !match(msg, /https?:\/\/|[\r\n]/) && match(msg, /[^ -~]/))
      return { error: 'invalid_edit', message: substr(msg, 0, 240) };
    return { error: 'storage_error' };
  }
};
