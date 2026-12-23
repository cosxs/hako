'use strict';
import * as fs from 'fs';
import { inspect } from './runtime.uc';
import { tailscale } from '../core/tailscale.uc';
import { base, switch_lock } from '../core/process.uc';

/**
 * @param {string} kind
 * @param {{method: string, args: object, task_id: string, source: string, id: string}} request
 * @param {string} job
 */
export function maintenance(kind, request, job) {
  const method = request.method, args = request.args;
  if (kind == 'rotate')
    return { ok: system('. /usr/share/hako/common.sh; rotate_logs') == 0 };
  if (kind == 'install') {
    // This lock also covers a worker left behind by a manager restart.
    const owner = fs.open(base + '/install.lock', 'a', 0600);
    if (!owner || !owner.lock('xn')) return { error: 'busy' };
    const path = job + '/package.apk';
    const log = base + '/install-' + request.task_id + '.log';
    if (request.source == 'upload') {
      const id = request.id;
      const upload = base + '/uploads/' + id + '.apk';
      if (type(id) != 'string' || !match(id, /^[0-9a-f]{32}$/) || !fs.rename(upload, path) ||
          fs.lstat(path)?.type != 'file') return { ok: false };
    } else if (system('/usr/share/hako/core-install.sh fetch ' + path + ' >' + log + ' 2>&1', 480000))
      return { ok: false };
    // Stop and network cleanup remain possible throughout the download.
    const lock = switch_lock();
    if (fs.stat(job + '/cancel') || fs.stat(base + '/stopping') ||
        match(fs.readfile('/proc/self/status') ?? '', /\nPPid:[ \t]+1\n/))
      return { error: 'cancelled' };
    const rc = system('/usr/share/hako/core-install.sh install ' + path + ' >>' + log + ' 2>&1');
    lock.close();
    return { ok: !rc };
  }
  if (method == 'core_takeover') {
    const lock = switch_lock();
    const result = system('. /usr/share/hako/common.sh; core_service_off', 15000);
    lock.close();
    return result ? { error: 'takeover_failed' } : { result: true };
  }
  if (method in ['tailscale_status','tailscale_auth']) {
    try {
      const action = method == 'tailscale_status' ? 'status' : args.action;
      return tailscale({ ...args, action }, job);
    } catch (e) { return { error: '' + e }; }
  }
  return inspect(method, args);
};
