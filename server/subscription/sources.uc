'use strict';

import * as fs from 'fs';
import { download } from './download.uc';
import { read_items } from '../config/native.uc';
import { cached, profiles, document, validate } from '../config/model.uc';
import { create } from '../store/catalog.uc';
import { profile_key, cache_key, require_ok } from '../store/transaction.uc';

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
};

function find_source(db, data, req) {
  if (req.method == 'remote') return { url: req.url };
  require_ok(req.method == 'group_update' ? !!req.id : req.method == 'profile_refresh' && !req.id, 'invalid_source');
  const source = filter(sources(db, data), s => s.profile === req.profile && (s.id ?? '') === (req.id ?? ''))[0];
  require_ok(source && !source.pending, 'source_changed');
  return source;
}

// Never hold the commit lock over HTTP or sing-box check. A downloaded
// document stays private until its source and validation are both current.
function spool(job, task) {
  return fs.dirname(job) + '/source-' + task;
}

function same_source(db, data, req) {
  const source = find_source(db, data, req);
  for (let k in ['epoch', 'url', 'agent'])
    require_ok(source[k] === req.source[k], 'source_changed');
  return source;
}

export function fetch_source(db, data, req, job) {
  const src = find_source(db, data, req);
  require_ok(type(src.url) == 'string' && length(src.url) <= 4096 &&
    match(src.url, /^https?:\/\/[^[:space:]]+$/i) && !match(src.agent ?? '', /[\r\n]/), 'invalid_source');
  const file = job + '/download';
  download(src.url, src.agent, file);
  const doc = document(fs.readfile(file));
  if (src.id) require_ok(length(doc.outbounds) || length(doc.endpoints), 'empty_subscription');
  require_ok(fs.rename(file, spool(job, req.task)));
  return { source: { url: src.url, epoch: src.epoch, agent: src.agent } };
};

function live_target(db, req) {
  return req.method != 'remote' && req.profile === db.get('hako','main','profile') &&
    db.get('hako','main','enabled') == '1';
}

export function publish_source(db, data, req, app, job, current, checking) {
  const source = same_source(db, data, req);
  const live = live_target(db, req);
  if (!live && !checking && req.checked !== current.commit_id) return { recheck: true };
  const text = fs.readfile(spool(job, req.task));
  require_ok(text, 'download_failed');
  if (req.method == 'remote') {
    require_ok(match(req.interval ?? '', /^[0-9]+h$/), 'invalid_source');
    return { name: create(db, data, { ...req, content: text }, app), runtime: false };
  }
  const now = time();
  let changed, pending;
  if (!source.id) {
    const key = profile_key(req.profile);
    changed = data[key] !== text;
    pending = changed && live;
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
    pending = changed && live;
    const content = { time: now, doc: payload, task: req.task };
    if (pending) record.pending = content;
    else record.active = content;
    data[key] = sprintf('%J', record);
  }
  if (!checking) validate(db, data, req.profile, true);
  return { name: req.profile, runtime: pending, pending, updated: changed, preserve: !!source.id || pending || !changed };
};

// The inactive path is checked against a fresh snapshot after download.
// A device edit, stop or profile switch invalidates this proof.
export function check_source(db, data, req, job, app, current) {
  const result = publish_source(db, data, req, app, job, current, true);
  const plan = validate(db, data, result.name, true).config;
  const path = job + '/check.json';
  const bytes = sprintf('%J', plan);
  require_ok(fs.writefile(path, bytes) === length(bytes));
  require_ok(system(['/usr/bin/sing-box', 'check', '-c', path, '-D', job, '--disable-color'], 5000) == 0, 'check_failed');
  return { checked: current.commit_id };
};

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
};
