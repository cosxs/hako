'use strict';
import * as fs from 'fs';
import { inspect } from './runtime.uc';
import { candidate } from './updates.uc';
import { download } from '../subscription/download.uc';
import { tailscale } from '../core/tailscale.uc';
import { CORE, base, switch_lock, instance } from '../core/process.uc';

/**
 * @param {string} kind
 * @param {{method: string, args: object, task_id: string, repair: boolean, version: string}} request
 * @param {string} job
 */
export function maintenance(kind, request, job) {
  const method = request.method, args = request.args;
  if (kind == 'update_check') {
    try {
      download('https://api.github.com/repos/cosxs/hako/releases/latest', 'Hako', job + '/download');
      return candidate(json(fs.readfile(job + '/download') ?? ''), request.version);
    } catch (e) { return { error: 'update_check_failed' }; }
  }
  if (kind == 'rotate')
    return { ok: system('. /usr/share/hako/common.sh; rotate_logs') == 0 };
  if (kind == 'install') {
    // This lock also covers a worker left behind by a manager restart.
    const owner = fs.open(base + '/install.lock', 'a', 0600);
    if (!owner || !owner.lock('xn')) return { error: 'busy' };
    const log = base + '/install-' + request.task_id + '.log';
    const mode = request.repair ? 'repair' : 'ensure';
    const next = CORE + '.new';
    const rc = system(`/usr/share/hako/core-install.sh ${mode} ${job} >${log} 2>&1`, 480000);
    if (rc == 10) return { ok: true, unchanged: true };
    if (rc == 11) return { error: 'no_space' };
    if (rc) return { error: 'download_failed' };

    // Prepare outside the switch lock so Stop remains available while downloading.
    const lock = switch_lock();
    function publish() {
      const active = instance();
      if (active && active.pid && system([next, 'check', '-c', base + '/run/' + active.id + '/config.json',
          '-D', base, '--disable-color'], 10000) != 0)
        return { error: 'check_failed' };
      if (fs.stat(job + '/cancel') || fs.stat(base + '/stopping') ||
          match(fs.readfile('/proc/self/status') ?? '', /\nPPid:[ \t]+1\n/))
        return { error: 'cancelled' };
      return fs.rename(next, CORE) ? { ok: true } : { error: 'storage_error' };
    }
    const result = publish();
    if (!result.ok) fs.unlink(next);
    lock.close();
    return result;
  }
  if (method in ['tailscale_status','tailscale_auth']) {
    try {
      const action = method == 'tailscale_status' ? 'status' : args.action;
      return tailscale({ ...args, action }, job);
    } catch (e) { return { error: '' + e }; }
  }
  return inspect(method, args);
};
