'use strict';

import * as fs from 'fs';
import { ROOT, read_items } from '../native.uc';
import { cached, profiles, document, validate } from '../config/model.uc';
import { create } from './catalog.uc';
import { profile_key, cache_key, require_ok } from './transaction.uc';

function interval(text) {
  const parts = match(text ?? '', /^([0-9]+([.][0-9]+)?)([smhd])$/);
  if (!parts) return 0;
  const value = +parts[1] * ({ s: 1, m: 60, h: 3600, d: 86400 })[parts[3]];
  return value > 0 ? max(60, int(value)) : 0;
}

export function sources(db, data) {
  const result = [];
  for (let name, p in profiles(db)) {
    if (p.type == 'remote') push(result, {
      profile: name, url: p.url, interval: interval(p.update_interval), last: +p.last_update,
      pending: data[cache_key(name, '_remote')] ? document(data[cache_key(name, '_remote')]).pending?.task : null
    });
    for (let row in read_items(db, name, document(data[profile_key(name)]))) {
      const sub = row.extra.subscription;
      if (!sub?.enabled || row.extra.enabled == '0') continue;
      const cache = cached(data, name, row);
      push(result, { profile: name, id: row.id, url: sub.policy_path, agent: sub.user_agent ?? '',
        epoch: cache?.epoch, interval: interval(sub.update_interval), last: cache?.active?.time ?? 0,
        pending: cache?.pending?.task });
    }
  }
  return result;
}

function find_source(db, data, req) {
  if (req.method == 'remote') return { url: req.url };
  require_ok(req.method == 'group_update' ? !!req.id : req.method == 'profile_refresh' && !req.id, 'invalid_source');
  const source = filter(sources(db, data), s => s.profile === req.profile && (s.id ?? '') === (req.id ?? ''))[0];
  require_ok(source && !source.pending, 'source_changed');
  return source;
}

// Invoked by a download worker AFTER the store lock has been released.
// Never pass caller-provided shell fragments, paths, or executable names.
export function fetch_source(db, data, req, job) {
  const src = find_source(db, data, req);
  require_ok(type(src.url) == 'string' && length(src.url) <= 4096 &&
    match(src.url, /^https?:\/\/[^[:space:]]+$/i) && !match(src.agent ?? '', /[\r\n]/), 'invalid_source');
  const file = job + '/download';
  const rc = system(['/bin/sh', '-c',
    'ulimit -f 2048; exec /bin/uclient-fetch --no-proxy -q -T 20 -O "$1" --user-agent "$2" "$3" >/dev/null 2>&1',
    'fetch', file, src.agent || 'Hako-next', src.url], 23000);
  require_ok(!rc && fs.stat(file)?.size > 0 && fs.stat(file).size <= 1048576, 'download_failed');
  const raw = fs.readfile(file);
  const doc = document(raw);
  if (src.id) require_ok(length(doc.outbounds) || length(doc.endpoints), 'empty_subscription');
  // Validate downloaded replacements that would not pass through the
  // active application pipeline. Never hold the writer lock during check.
  if (ROOT == '/etc/hako' && (req.method == 'remote' ||
      db.get('hako', 'main', 'profile') != req.profile || db.get('hako', 'main', 'enabled') != '1')) {
    let name = req.profile;
    if (req.method == 'remote') name = create(db, data, { ...req, content: raw }, '');
    else if (!src.id) data[profile_key(name)] = raw;
    else {
      const key = cache_key(name, src.id);
      const record = document(data[key]);
      record.pending = { doc };
      data[key] = sprintf('%J', record);
    }
    const plan = validate(db, data, name, true).config;
    const path = job + '/check.json';
    const bytes = sprintf('%J', plan);
    require_ok(fs.writefile(path, bytes) === length(bytes));
    require_ok(system(['/usr/bin/sing-box',
      'check', '-c', path, '-D', job, '--disable-color'], 4500) == 0, 'check_failed');
  }
  // Keep the body in a private spool until the writer claims it.
  const token = fs.dirname(job) + '/source-' + req.task;
  require_ok(fs.rename(file, token));
  return { source: src };
}

export function publish_source(db, data, req, app, job) {
  const file = fs.dirname(job) + '/source-' + req.task;
  const text = fs.readfile(file);
  fs.unlink(file);
  require_ok(text, 'download_failed');
  const source = find_source(db, data, req);
  for (let k in ['epoch', 'url', 'agent'])
    require_ok(source[k] === req.source[k], 'source_changed');
  if (req.method == 'remote') {
    require_ok(match(req.interval ?? '', /^[0-9]+h$/), 'invalid_source');
    const name = create(db, data, { ...req, content: text }, app);
    return { name, runtime: false };
  }
  const active = req.profile == db.get('hako', 'main', 'profile');
  const now = time();
  let changed = false, pending = false;
  if (!source.id) {
    const key = profile_key(req.profile);
    changed = data[key] !== text;
    pending = changed && active && db.get('hako', 'main', 'enabled') == '1';
    if (pending) {
      data[cache_key(req.profile, '_remote')] = sprintf('%J', { pending: { task: req.task, text, time: now } });
    } else {
      data[key] = text;
      db.set('hako', 'profile_' + req.profile, 'last_update', '' + now);
    }
  } else {
    const key = cache_key(req.profile, req.id);
    const record = document(data[key]);
    const doc = document(text);
    const payload = { outbounds: doc.outbounds ?? [], endpoints: doc.endpoints ?? [] };
    changed = sprintf('%J', record.active?.doc) != sprintf('%J', payload);
    pending = changed && active && db.get('hako', 'main', 'enabled') == '1';
    const content = { time: now, doc: payload, task: req.task };
    if (pending) record.pending = content;
    else record.active = content;
    data[key] = sprintf('%J', record);
  }
  validate(db, data, req.profile, true);
  return { name: req.profile, runtime: active && changed, pending, updated: changed, preserve: !!source.id || pending || !changed };
}

// Finalize only the matching candidate. Failed startup never overwrites the
// previous cache. A later save or refresh invalidates the old task's token.
export function settle_source(db, data, req) {
  const key = cache_key(req.profile, req.id || '_remote');
  require_ok(data[key], 'source_changed');
  const record = document(data[key]);
  require_ok(record.pending?.task === req.task, 'source_changed');
  if (!req.id) {
    if (req.ok) {
      data[profile_key(req.profile)] = record.pending.text;
      db.set('hako', 'profile_' + req.profile, 'last_update', '' + record.pending.time);
    }
    delete data[key];
    return { name: req.profile, preserve: !req.ok, runtime: false };
  }
  if (req.ok) record.active = record.pending;
  delete record.pending;
  data[key] = sprintf('%J', record);
  return { name: req.profile, preserve: true, runtime: false };
}
