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

const fixed = ['device', 'settings'];

/**
 * @typedef {object} Store
 * @property {string} root
 * @property {fs.file} lock
 * @property {object} files
 * @property {object|null} current
 */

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
/**
 * @param {string} root
 * @param {string} key
 */
function resolve(root, key) {
  if (key == 'device') return root + '/sing-box.json';
  if (key == 'settings') return root == '/etc/hako' ? '/etc/config/hako' : root + '/config/hako';
  if (key == 'profile') return root + '/profiles/default.json';
  const parts = split(key, '.');
  if (parts[0] == 'p' && length(parts) == 2 && profile_key(parts[1]) == key)
    return root + '/profiles/' + parts[1] + '.json';
  if (parts[0] == 's' && length(parts) == 3 && cache_key(parts[1], parts[2]) == key)
    return root + '/subscriptions/' + parts[1] + '.' + parts[2] + '.json';
  die('invalid_scope');
}

// The index lives only as long as the lock. Collect abandoned staging
// files during the same directory walk that discovers user documents.
/** @param {string} root */
function scan(root) {
  const files = {};
  for (let key in fixed) files[key] = resolve(root, key);
  for (let folder in ['profiles', 'subscriptions']) {
    const dir = root + '/' + folder;
    const entries = fs.lsdir(dir) ?? die('storage_error');
    for (let file in sort(entries)) {
      if (match(file, /^[A-Za-z0-9_.]+[.]json[.]next$/)) fs.unlink(dir + '/' + file);
      if (!match(file, /[.]json$/)) continue;
      const stem = substr(file, 0, -5);
      const key = folder == 'profiles' ? profile_key(stem) : 's.' + stem;
      const path = resolve(root, key);
      require_ok(fs.lstat(path)?.type == 'file', 'invalid_scope');
      files[key] = path;
    }
  }
  return files;
}

/** @param {string} path */
export function private_dir(path) {
  if (!fs.lstat(path)) require_ok(fs.mkdir(path, 0700));
  const stat = fs.lstat(path);
  if (!stat || stat.type != 'directory') die('storage_error');
  if (stat.mode != 0700) require_ok(fs.chmod(path, 0700));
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

/** @param {string} root */
export function state(root) {
  const raw = read(root + '/state.json');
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

/** @param {Store} tx */
export function read_settings(tx) { return read(tx.files.settings); };

/** @param {Store} tx */
export function contents(tx) {
  const data = {};
  for (let key, path in tx.files) data[key] = read(path);
  return data;
};

/**
 * @param {string} path
 * @param {string} [error]
 */
export function file_digest(path, error) {
  const value = sha256_file(path);
  require_ok(type(value) == 'string' && length(value) == 64, error);
  return value;
};

// Reuse paths, never cached digests. Hash the bytes the editor actually read.
/**
 * @param {Store} tx
 * @param {object} [data]
 */
export function hashes(tx, data) {
  const out = {};
  for (let key, path in tx.files) {
    if (data) require_ok(type(data[key]) == 'string');
    out[key] = data ? sha256(data[key]) : file_digest(path);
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

// Delete the undo record durably before reclaiming its backups.
/** @param {string} root */
function clean(root) {
  const dir = root + '/transaction';
  const journal = dir + '/undo.json';
  if (fs.lstat(journal)) {
    require_ok(fs.unlink(journal));
    sync([dir]);
  }
  for (let key in fs.lsdir(dir) ?? [])
    if (key in fixed || key == 'profile' || match(key, /^[ps][.][a-zA-Z0-9_.]+$/)) fs.unlink(dir + '/' + key);
  for (let key in fixed) fs.unlink(resolve(root, key) + '.next');
  fs.unlink(journal + '.next');
  fs.unlink(root + '/state.json.next');
}

// The marker decides whether to keep the new files or restore the old ones.
// Resolve every journal key before modifying anything, including on replay.
/**
 * @param {string} root
 * @param {object|null} current
 * @param {string} raw
 */
function recover(root, current, raw) {
  let record;
  try { record = json(raw); } catch (e) { die('recovery_failed'); }
  require_ok(type(record?.revision) == 'string' && length(record.revision) &&
    type(record.changed) == 'array' && length(record.changed) && type(record.previous) == 'object', 'recovery_failed');
  const paths = {};
  for (let key in record.changed) paths[key] = resolve(root, key);
  if (current && current.commit_id === record.revision) return current.hashes;
  require_ok((current?.commit_id ?? '') === (record.previous.commit_id ?? ''), 'recovery_failed');
  require_ok(!current || type(record.previous.hashes) == 'object', 'recovery_failed');
  for (let key, path in paths) {
    const backup = root + '/transaction/' + key;
    if (!current || !(key in record.previous.hashes)) {
      if (fs.lstat(path)) require_ok(fs.unlink(path));
    } else if (fs.lstat(backup)) {
      require_ok(fs.rename(backup, path));
    }
  }
  sync([root + '/profiles', root + '/subscriptions', fs.dirname(resolve(root, 'settings')), root, root + '/transaction']);
  return current ? record.previous.hashes : null;
}

/** @param {string} root */
export function open_store(root) {
  private_dir(root);
  const lock = fs.open(root + '/.lock', 'a', 0600);
  require_ok(lock && lock.lock('x'));
  for (let dir in ['profiles', 'subscriptions', 'transaction']) private_dir(root + '/' + dir);
  if (root !== '/etc/hako') private_dir(root + '/config');
  const current = state(root);
  const raw = read(root + '/transaction/undo.json');
  const expected = raw == null ? null : recover(root, current, raw);
  const tx = { root, lock, current, files: scan(root) };
  if (raw != null) {
    if (expected) require_ok(sprintf('%J', hashes(tx)) == sprintf('%J', expected), 'recovery_failed');
    sync([root]);
  }
  clean(root);
  return tx;
};

// Caller holds the store lock. The old files use reserved space, so rollback
// does not have to allocate a second copy when the device is out of space.
/**
 * @param {Store} tx
 * @param {object} before
 * @param {object} changes
 * @param {integer} generation
 * @param {object|null} external
 * @param {boolean} enabled
 * @param {boolean} [preserve]
 */
export function commit(tx, before, changes, generation, external, enabled, preserve) {
  const root = tx.root, previous = tx.current;
  const journal = root + '/transaction/undo.json', marker = root + '/state.json';
  const revision = trim(fs.readfile('/proc/sys/kernel/random/uuid') ?? die('storage_error'));
  const changed = keys(changes);
  const staged = [];
  let structural = false;
  for (let key in changed) {
    const path = resolve(root, key);
    require_ok(type(changes[key]) == 'string' || (changes[key] == null && !(key in fixed)));
    if (!(key in tx.files) || changes[key] == null) structural = true;
    if (previous && before[key] != null) {
      const backup = root + '/transaction/' + key;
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
      [...staged, root + '/transaction', root + '/profiles', root + '/subscriptions', fs.dirname(tx.files.settings), root]);
    for (let key in changed) {
      const path = resolve(root, key);
      if (changes[key] == null) require_ok(fs.unlink(path));
      else require_ok(fs.rename(path + '.next', path));
    }
  }
  if (structural) tx.files = scan(root);
  const next = { commit_id: revision, revision: preserve && previous ? previous.revision : revision, desired_generation: generation, hashes: external || hashes(tx),
    enabled: enabled ?? previous?.enabled ?? false };
  replace(marker, next, length(staged) ? uniq(map(changed, key => fs.dirname(resolve(root, key)))) : []);
  if (length(staged)) clean(root);
  tx.current = next;
  return next;
};
