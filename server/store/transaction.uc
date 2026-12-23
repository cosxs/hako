'use strict';

import * as fs from 'fs';
import { sha256_file, sha256 } from 'digest';

// All documents except the system UCI package live under the profile root. Never derive a path from an RPC,
// a profile title, or a journal entry.
/**
 * @param {unknown} ok - A condition or a system call result checked for truthiness.
 * @param {string} [reason]
 */
export function require_ok(ok, reason) {
  if (!ok) die(reason || 'storage_error');
};

const fixed = {
  device: 'sing-box.json',
  settings: 'config/hako'
};
const files = { ...fixed };

/** @param {string|null} name */
export function profile_key(name) {
  require_ok(type(name) == 'string' && match(name, /^[a-z0-9_]{1,32}$/), 'invalid_scope');
  return name == 'default' ? 'profile' : 'p.' + name;
};

/**
 * @param {string|null} name
 * @param {string|null} id
 */
export function cache_key(name, id) {
  profile_key(name);
  require_ok(type(id) == 'string' && match(id, /^[A-Za-z0-9_]{1,64}$/), 'invalid_scope');
  return 's.' + name + '.' + id;
};

// Both transaction recovery and new writes resolve these logical keys
// through the same strict filename policy. No paths are accepted over RPC.
/** @param {string} key */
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
    const entries = fs.lsdir(folder) ?? die('storage_error');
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

/** @param {string} path */
export function private_dir(path) {
  if (!fs.lstat(path)) require_ok(fs.mkdir(path, 0700));
  const stat = fs.lstat(path);
  if (!stat || stat.type != 'directory') die('storage_error');
  if (stat.mode != 0700) require_ok(fs.chmod(path, 0700));
};

/** @param {string} root */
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
};

/** @param {array} paths */
function sync(paths) {
  require_ok(system(['/bin/fsync', ...paths]) == 0);
}

/** @param {string} path */
function read(path) {
  const info = fs.lstat(path);
  if (!info) return null;
  require_ok(info.type == 'file');
  const raw = fs.readfile(path);
  require_ok(type(raw) == 'string');
  return raw;
}

export function read_settings() { return read(fixed.settings); };

export function state() {
  const raw = read(marker);
  if (raw == null) return null;
  let value;
  try { value = json(raw); } catch (e) { die('state_invalid'); }
  require_ok(type(value?.revision) == 'string' && length(value.revision) &&
    type(value.desired_generation) == 'int' && type(value.hashes) == 'object', 'state_invalid');
  for (let key in fixed) {
    const hash = value.hashes[key];
    require_ok(type(hash) == 'string' && length(hash) == 64, 'state_invalid');
  }
  return value;
};

export function contents() {
  const data = {};
  for (let key, path in files) data[key] = read(path);
  return data;
};

// Hash the same bytes the editor sees, including same-size external edits.
// During an audit or a generation check no document needs to enter memory.
/** @param {object} [data] */
export function hashes(data) {
  if (!data) scan();
  const out = {};
  for (let key, path in files) {
    const digest = data ? sha256(data[key]) : sha256_file(path);
    require_ok(type(digest) == 'string' && length(digest) == 64);
    out[key] = digest;
  }
  return out;
};

/**
 * @param {string} path
 * @param {string} bytes
 */
function write(path, bytes) {
  const info = fs.lstat(path);
  require_ok(!info || info.type == 'file');
  const file = fs.open(path, 'w', 0600);
  require_ok(file && file.write(bytes) === length(bytes) && file.flush() && file.close());
}

/**
 * @param {string} path
 * @param {object} value
 * @param {array} [pending]
 */
export function replace(path, value, pending) {
  const tmp = path + '.next';
  write(tmp, sprintf('%J\n', value));
  sync([tmp, ...(pending ?? [])]);
  require_ok(fs.rename(tmp, path));
  sync([fs.dirname(path)]);
};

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
      if (!current || !(key in record.previous.hashes)) {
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
};

// Caller holds the store lock. The old files use reserved space, so rollback
// does not have to allocate a second copy when the device is out of space.
/**
 * @param {object|null} previous
 * @param {object} before
 * @param {object} changes
 * @param {integer} generation
 * @param {object|null} external
 * @param {boolean} enabled
 * @param {boolean} [preserve]
 */
export function commit(previous, before, changes, generation, external, enabled, preserve) {
  const revision = trim(fs.readfile('/proc/sys/kernel/random/uuid') ?? die('storage_error'));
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
    // Flush staged data together with each temporary marker, before its
    // rename. The journal and the commit marker keep separate barriers.
    replace(journal, { revision, changed, previous: previous || { revision: '' } },
      [...staged, 'transaction', 'profiles', 'subscriptions', fs.dirname(fixed.settings), '.']);
    for (let key in changed) {
      const path = files[key];
      if (changes[key] == null) require_ok(fs.unlink(path));
      else require_ok(fs.rename(path + '.next', path));
    }
  }
  const next = { commit_id: revision, revision: preserve && previous ? previous.revision : revision, desired_generation: generation, hashes: external || hashes(),
    enabled: enabled ?? previous?.enabled ?? false };
  replace(marker, next, length(staged) ? uniq(map(changed, key => fs.dirname(resolve(key)))) : []);
  if (length(staged)) clean();
  return next;
};
