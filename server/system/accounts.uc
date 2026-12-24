'use strict';
import { readfile } from 'fs';

// Only expose the username and UID from each passwd entry.
export function router_users() {
  const path = getenv('HAKO_PASSWD') || '/etc/passwd';
  const ids = {};
  for (let line in split(readfile(path) ?? '', '\n')) {
    const fields = split(line, ':');
    if (length(fields[0]) && match(fields[2] ?? '', /^[0-9]+$/))
      ids[fields[0]] = +fields[2];
  }
  return ids;
};

/** @param {array|string|null} entries */
export function bypass_uids(entries) {
  const ids = router_users();
  const result = [];
  for (let entry in (type(entries) == 'array' ? entries : (entries ? [entries] : []))) {
    const id = type(entry) == 'string' && match(entry, /^[0-9]+$/) ? +entry : ids[entry];
    if (type(id) == 'int' && id >= 0 && id < 4294967295)
      push(result, id);
  }
  return uniq(result);
};
