'use strict';

import * as fs from 'fs';

// All documents except the system UCI package live under the profile root. Never derive a path from an RPC,
// a profile title, or a journal entry.
export function require_ok(ok, reason) {
  if (!ok) die(reason || 'storage_error');
}

const fixed = {
  device: 'sing-box.json',
  settings: 'config/hako'
};
const files = { ...fixed };

export function profile_key(name) {
  require_ok(type(name) == 'string' && match(name, /^[a-z0-9_]{1,32}$/), 'invalid_scope');
  return name == 'default' ? 'profile' : 'p.' + name;
}

export function cache_key(name, id) {
  profile_key(name);
  require_ok(type(id) == 'string' && match(id, /^[A-Za-z0-9_]{1,64}$/), 'invalid_scope');
  return 's.' + name + '.' + id;
}

// Both transaction recovery and new writes resolve these logical keys
// through the same strict filename policy. No paths are accepted over RPC.
function resolve(key) {
  if (key == 'profile') return 'profiles/default.json';
  if (exists(fixed, key)) return fixed[key];
  const parts = split(key, '.');
  if (parts[0] == 'p' && length(parts) == 2 && profile_key(parts[1]) == key)
    return 'profiles/' + parts[1] + '.json';
  if (parts[0] == 's' && length(parts) == 3 && cache_key(parts[1], parts[2]) == key)
    return 'subscriptions/' + parts[1] + '.' + parts[2] + '.json';
  die('invalid_scope');
}

function scan() {
  for (let key in keys(files)) delete files[key];
  for (let key, path in fixed) files[key] = path;
  for (let folder in ['profiles', 'subscriptions']) {
    const entries = fs.lsdir(folder);
    require_ok(entries);
    for (let file in sort(entries)) {
      if (!match(file, /[.]json$/)) continue;
      const stem = substr(file, 0, -5);
      const key = folder == 'profiles' ? profile_key(stem) : 's.' + stem;
      const path = resolve(key);
      require_ok(fs.lstat(path)?.type == 'file', 'invalid_scope');
      files[key] = path;
    }
  }
}

const journal = 'transaction/undo.json';
const marker = 'state.json';

export function private_dir(path) {
  if (!fs.lstat(path)) require_ok(fs.mkdir(path, 0700));
  const stat = fs.lstat(path);
  require_ok(stat?.type == 'directory');
  if (stat.mode != 0700) require_ok(fs.chmod(path, 0700));
}

export function lock_store(root) {
  private_dir(root);
  if (root === '/etc/hako') fixed.settings = '/etc/config/hako';
  require_ok(fs.chdir(root));
  const lock = fs.open('.lock', 'a', 0600);
  require_ok(lock && lock.lock('x'));
  for (let path in ['profiles', 'subscriptions', 'transaction']) private_dir(path);
  if (root !== '/etc/hako') private_dir('config');
  scan();
  return lock;
}

function sync(paths) {
  require_ok(system(['/bin/fsync', ...paths]) == 0);
}

function read(path) {
  if (!fs.lstat(path)) return null;
  require_ok(fs.lstat(path).type == 'file');
  const raw = fs.readfile(path);
  require_ok(type(raw) == 'string');
  return raw;
}

export function state() {
  const raw = read(marker);
  if (raw == null) return null;
  let value;
  try { value = json(raw); } catch (e) { die('state_invalid'); }
  require_ok(type(value?.revision) == 'string' && length(value.revision) &&
    type(value.desired_generation) == 'int' && type(value.hashes) == 'object', 'state_invalid');
  for (let key in fixed)
    require_ok(type(value.hashes[key]) == 'string' && length(value.hashes[key]) == 64, 'state_invalid');
  return value;
}

export function contents() {
  const data = {};
  for (let key, path in files) data[key] = read(path);
  return data;
}

// Use a fixed command and one invocation for the whole set. A replacement
// written outside Hako invalidates the editor even if mtime and size match.
export function hashes() {
  scan();
  // Every path consists only of fixed components and validated ASCII IDs.
  const paths = map(keys(files), (key) => files[key]);
  const p = fs.popen('/usr/bin/sha256sum ' + join(' ', paths), 'r');
  require_ok(p);
  const out = {};
  for (let key, path in files) {
    const row = p.read('line');
    require_ok(row && substr(row, 64) == '  ' + path + '\n');
    out[key] = substr(row, 0, 64);
  }
  require_ok(p.close() == 0);
  return out;
}

function write(path, bytes) {
  require_ok(!fs.lstat(path) || fs.lstat(path).type == 'file');
  const file = fs.open(path, 'w', 0600);
  require_ok(file && file.write(bytes) === length(bytes) && file.flush() && file.close());
}

export function replace(path, value) {
  const tmp = path + '.next';
  write(tmp, sprintf('%J\n', value));
  sync([tmp]);
  require_ok(fs.rename(tmp, path));
  sync([fs.dirname(path)]);
}

function clean() {
  if (fs.lstat(journal)) {
    require_ok(fs.unlink(journal));
    sync(['transaction']);
  }
  for (let key, path in files) {
    fs.unlink('transaction/' + key);
    fs.unlink(path + '.next');
  }
  for (let key in fs.lsdir('transaction') ?? [])
    if (match(key, /^[ps][.][a-zA-Z0-9_.]+$/)) fs.unlink('transaction/' + key);
  for (let folder in ['profiles', 'subscriptions'])
    for (let f in fs.lsdir(folder) ?? [])
      if (match(f, /^[A-Za-z0-9_.]+[.]json[.]next$/)) fs.unlink(folder + '/' + f);
  fs.unlink(journal + '.next');
  fs.unlink(marker + '.next');
}

// The state file is the commit point. A surviving journal means that we must
// either restore the previous inputs or finish publishing the recorded set.
// Restoration itself can be interrupted and repeated.
export function recover() {
  const raw = read(journal);
  if (raw == null) {
    clean();
    return;
  }
  let record;
  try { record = json(raw); } catch (e) { die('recovery_failed'); }
  const current = state();
  require_ok(type(record?.revision) == 'string' && length(record.revision) &&
    type(record.changed) == 'array' && length(record.changed) && type(record.previous) == 'object', 'recovery_failed');
  for (let key in record.changed) files[key] = resolve(key);
  if (current?.commit_id === record.revision) {
    require_ok(sprintf('%J', hashes()) == sprintf('%J', current.hashes), 'recovery_failed');
  } else {
    require_ok((current?.commit_id ?? '') === (record.previous.commit_id ?? ''), 'recovery_failed');
    for (let key in record.changed) {
      const path = files[key], backup = 'transaction/' + key;
      if (!current || !exists(record.previous.hashes, key)) {
        if (fs.lstat(path)) require_ok(fs.unlink(path));
      } else if (fs.lstat(backup)) {
        require_ok(fs.rename(backup, path));
      }
    }
    sync(['profiles', 'subscriptions', fs.dirname(fixed.settings), '.', 'transaction']);
    if (current)
      require_ok(sprintf('%J', hashes()) == sprintf('%J', record.previous.hashes), 'recovery_failed');
  }
  sync(['.']);
  clean();
}

// Caller holds the store lock. The old files use reserved space, so rollback
// does not have to allocate a second copy when the device is out of space.
export function commit(previous, before, changes, generation, external, enabled, preserve) {
  const revision = trim(fs.readfile('/proc/sys/kernel/random/uuid'));
  const changed = keys(changes);
  const staged = [];
  for (let key in changed) {
    const path = resolve(key);
    files[key] = path;
    require_ok(type(changes[key]) == 'string' || (changes[key] == null && !exists(fixed, key)));
    if (previous && before[key] != null) {
      const backup = 'transaction/' + key;
      write(backup, before[key]);
      push(staged, backup);
    }
    if (changes[key] == null) continue;
    write(path + '.next', changes[key]);
    push(staged, path + '.next');
  }
  if (length(staged)) {
    sync([...staged, 'transaction', 'profiles', 'subscriptions', fs.dirname(fixed.settings), '.']);
    replace(journal, { revision, changed, previous: previous || { revision: '' } });
    for (let key in changed) {
      const path = files[key];
      if (changes[key] == null) require_ok(fs.unlink(path));
      else require_ok(fs.rename(path + '.next', path));
    }
    sync(['profiles', 'subscriptions', fs.dirname(fixed.settings), '.']);
  }
  const next = { commit_id: revision, revision: preserve ? previous.revision : revision, desired_generation: generation, hashes: external || hashes(),
    enabled: enabled ?? previous?.enabled ?? false };
  replace(marker, next);
  if (length(staged)) clean();
  return next;
}
