'use strict';

import * as fs from 'fs';
import { connect } from 'ubus';
import { clash_api, clash_request } from './clash.uc';
import { private_dir, require_ok } from '../store/transaction.uc';

const name = 'hako-core';
const core = '/usr/bin/sing-box';
const prefix = ['/usr/share/hako/run.sh', 'run', '-c'];
export const base = '/var/run/hako';
const runs = base + '/run/';
let bus;

export function switch_lock() {
  const lock = fs.open(base + '/switch.lock', 'a', 0600);
  require_ok(lock && lock.lock('x'));
  return lock;
};

export function uuid() {
  return trim(fs.readfile('/proc/sys/kernel/random/uuid'));
};

function directory(id) {
  require_ok(type(id) == 'string' && match(id, /^[0-9a-f-]{36}$/), 'invalid_run');
  return runs + id;
}

function command(id) {
  const dir = directory(id);
  return [...prefix, dir + '/config.json', '-D', base, '--disable-color'];
}

function service(method, params) {
  bus ??= connect(null, 2);
  require_ok(bus, 'procd_unavailable');
  const result = bus.call('service', method, { name, ...params });
  require_ok(!bus.error(), 'procd_failed');
  return result;
}

// The service name alone is not proof of ownership. Never touch an unrelated
// instance, even when an administrator has reused the service name.
export function instance() {
  const existing = service('list', {})?.[name];
  if (!existing) return null;
  const inst = existing.instances?.core;
  const id = split(inst?.command?.[3] ?? '', '/')[-2];
  require_ok(length(keys(existing.instances ?? {})) == 1 && inst &&
    sprintf('%J', inst.command) === sprintf('%J', command(id)), 'service_conflict');
  return { id, pid: inst.running ? inst.pid : null };
};

export function stop_core() {
  const old = instance();
  if (!old) return;
  service('delete', {});
  for (let i = 0; i < 35; i++) {
    if (!instance() && (!old.pid || !fs.stat('/proc/' + old.pid))) return;
    sleep(80);
  }
  die('stop_failed');
};

export function discard(id) {
  const dir = directory(id);
  fs.unlink(dir + '/config.json');
  fs.rmdir(dir);
};

export function checked_plan(id) {
  const plan = json(fs.readfile(directory(id) + '/config.json'));
  return plan;
};

export function digest(id) {
  const path = directory(id) + '/config.json';
  const proc = fs.popen('/usr/bin/sha256sum ' + path, 'r');
  const line = proc?.read('line');
  require_ok(line && proc.close() == 0 && match(line, /^[a-f0-9]{64} /), 'invalid_run');
  return substr(line, 0, 64);
};

export function prune(keep) {
  for (let id in fs.lsdir(runs) ?? [])
    if (match(id, /^[0-9a-f-]{36}$/) && id != keep) discard(id);
};

export function build(plan, id) {
  private_dir(base + '/run');
  const dir = directory(id);
  require_ok(fs.mkdir(dir, 0700));
  const data = sprintf('%J\n', plan);
  const path = dir + '/config.json';
  require_ok(fs.writefile(path, data) === length(data));
  require_ok(fs.access(core, 'x'), 'core_missing');
  require_ok(system('. /usr/share/hako/common.sh; ! core_service_active') == 0, 'service_conflict');
  require_ok(system('. /usr/share/hako/common.sh; version_ge "$(core_version)" "$CORE_MIN_VERSION"') == 0, 'core_unsupported');
  require_ok(system(['/bin/sh', '-c', 'exec /usr/bin/sing-box check -c "$1" -D /var/run/hako --disable-color >>/var/log/hako/core.log 2>&1', 'check', path], 5000) == 0, 'check_failed');
};

// Check ownership before sending an API secret. The controller may
// listen on IPv4, IPv6 or a wildcard address.
export function owns_listener(pid, port) {
  const proc = '/proc/' + pid;
  const sockets = {};
  for (let fd in fs.lsdir(proc + '/fd') ?? [])
    sockets[fs.readlink(proc + '/fd/' + fd)] = true;
  for (let file in ['tcp', 'tcp6']) {
    for (let row in split(fs.readfile('/proc/net/' + file) ?? '', '\n')) {
      const col = split(trim(row), /[[:space:]]+/);
      if (col[3] == '0A' && split(col[1] ?? '', ':')[1] == sprintf('%04X', port) &&
          sockets['socket:[' + col[9] + ']']) return true;
    }
  }
  return false;
};

export function ready(inst) {
  if (!inst?.pid || fs.readlink('/proc/' + inst.pid + '/exe') != core) return false;
  let config;
  try { config = checked_plan(inst.id); } catch (e) { return false; }
  const api = clash_api(config);
  if (!api) return true;
  if (!owns_listener(inst.pid, api.port)) return false;
  return clash_request(api, 'GET', '/configs')?.status == 200;
};

export function outbound_mode(inst, wanted) {
  const config = json(fs.readfile(directory(inst.id) + '/config.json'));
  const api = clash_api(config);
  if (!api) return null;
  const actual = clash_request(api, 'GET', '/configs')?.data;
  require_ok(actual?.mode, 'mode_failed');
  const modes = actual['mode-list'] ?? [actual.mode];
  const mode = filter(modes, v => lc(v) == lc(wanted || 'Rule'))[0] ?? actual.mode;
  if (mode !== actual.mode) {
    const change = clash_request(api, 'PATCH', '/configs', sprintf('%J', { mode }));
    require_ok(change?.status == 204 && clash_request(api, 'GET', '/configs')?.data?.mode === mode, 'mode_failed');
  }
  return { mode, modes };
};

export function launch(id) {
  require_ok(!fs.stat(base + '/stopping'), 'stopping');
  require_ok(system('. /usr/share/hako/common.sh; ! core_service_active') == 0, 'service_conflict');
  instance();
  service('set', { instances: { core: { command: command(id), term_timeout: 2 } } });
  for (let i = 0; i < 45; i++) {
    sleep(80);
    const inst = instance();
    if (inst?.id != id) continue;
    if (ready(inst)) return inst;
    if (i > 7 && !inst.pid) break;
  }
  return null;
};
