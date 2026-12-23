'use strict';
import { stat, open } from 'fs';

const LOG_DIR = '/var/log/hako';
const LOG_NAMES = [ 'app', 'core' ];
const LOG_BYTES = 256 * 1024;
// the latest events of the plugin log
const EVENTS = 20;

/** @param {{args: object}} req */
function log_read(req) {
  const name = req.args?.name;
  if (!(name in LOG_NAMES))
    return { error: 'invalid log' };

  const path = `${LOG_DIR}/${name}.log`;
  const size = stat(path)?.size ?? 0;

  // a log smaller than the offset was rotated or emptied: start over
  let offset = max(0, +(req.args?.offset ?? 0));
  if (offset > size)
    offset = 0;

  const start = (size - offset > LOG_BYTES) ? size - LOG_BYTES : offset;
  let content = '';

  if (size > start) {
    const file = open(path);
    if (file) {
      file.seek(start);
      content = file.read(LOG_BYTES) ?? '';
      file.close();
    }

    // skip the partial first line when starting mid-file
    if (start > offset)
      content = substr(content, index(content, '\n') + 1);
  }

  return { content: content, size: size };
}

/** @param {object} req */
function events(req) {
  const text = log_read({ args: { name: 'app' } }).content;
  const content = type(text) == 'string' ? trim(text) : '';
  const lines = length(content) ? split(content, '\n') : [];

  return { events: reverse(slice(lines, -EVENTS)) };
}

export { log_read, events };
