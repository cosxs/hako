'use strict';
import { readfile, lsdir, stat } from 'fs';

// Resolve names on the device. Do not expose any other passwd/group fields.
/** @param {string} path */
function accounts(path) {
  const ids = {};
  for (let line in split(readfile(path) ?? '', '\n')) {
    const fields = split(line, ':');
    if (length(fields[0]) && match(fields[2] ?? '', /^[0-9]+$/))
      ids[fields[0]] = +fields[2];
  }
  return ids;
}

function router_users() {
  return accounts(getenv('HAKO_PASSWD') || '/etc/passwd');
}

function router_groups() {
  return accounts(getenv('HAKO_GROUP') || '/etc/group');
}

// procd puts each instance below services/<service>/<instance>. Match the
// parent so adding an instance does not require another rule.
function router_services() {
  const dir = '/sys/fs/cgroup/services';
  const services = {};
  if (!stat('/sys/fs/cgroup/cgroup.controllers'))
    return services;
  for (let name in lsdir(dir) ?? []) {
    if (!match(name, /^[a-zA-Z0-9_][a-zA-Z0-9_.@+-]*$/))
      continue;
    const entry = stat(`${dir}/${name}`);
    if (entry && entry.type == 'directory')
      services[name] = entry.inode;
  }
  return services;
}

/**
 * @param {array|string|null} entries
 * @param {object} ids
 */
function bypass_ids(entries, ids) {
  const result = [];
  for (let entry in (type(entries) == 'array' ? entries : (entries ? [entries] : []))) {
    const id = type(entry) == 'string' && match(entry, /^[0-9]+$/) ? +entry : ids[entry];
    if (type(id) == 'int' && id >= 0 && id < 4294967295)
      push(result, id);
  }
  return uniq(result);
}

export { router_users, router_groups, router_services, bypass_ids };
