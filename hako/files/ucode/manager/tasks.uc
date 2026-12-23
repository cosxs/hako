'use strict';

import * as loop from 'uloop';
import * as fs from 'fs';

function cleanup(job) {
  for (let name in ['input', 'output', 'hako', 'delta/hako', 'package.apk', 'download', 'check.json', 'candidate.json', 'secret', 'tag', 'out', 'err', 'url', 'agent']) fs.unlink(job + '/' + name);
  fs.rmdir(job + '/delta');
  fs.rmdir(job);
}

// Each worker owns a single private directory. A successful exit alone is
// insufficient: uloop may also report code 0 for a signal exit.
export function run(ctx, kind, request, callback) {
  const job = fs.mkdtemp(ctx.dir + '/job.XXXXXX');
  const input = sprintf('%J', request);
  let child, deadline, failure;
  function finish(code) {
    child = null;
    if (deadline) deadline.cancel();
    let response;
    if (!code && !failure) {
      try { response = json(fs.readfile(job + '/output')); } catch (e) {}
    }
    if (job) cleanup(job);
    if (failure != 'cancelled')
      callback(type(response) == 'object' ? response : { error: failure || 'worker_failed' });
  }
  function stop(reason) {
    if (!child || failure) return;
    failure = reason;
    system(['/bin/kill', '-KILL', '' + child.pid()]);
  }
  if (job && fs.writefile(job + '/input', input) === length(input)) {
    const base = kind == 'probe' ? ctx.socket : ctx.root;
    const app = fs.dirname(ctx.worker);
    const env = { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', HAKO_ROOT: ctx.root,
      HAKO_TEMPLATE_DIR: app + '/template', HAKO_TAILSCALE_ROOT: ctx.root + '/tailscale' };
    child = loop.process('/usr/bin/ucode', [ctx.worker, kind, job, base], env, finish);
  }
  if (!child) {
    finish(1);
    return;
  }
  const timeout = kind == 'install' ? 600000 : kind in ['fetch','system'] ? 32000 : kind == 'probe' ? 3000 : kind in ['activate', 'reconcile', 'network'] ? 16000 : 8000;
  deadline = loop.timer(timeout, () => stop('timeout'));
  return () => stop('cancelled');
}

export function start_probe(ctx, task) {
  const started = clock(true);
  task.state = 'running';
  return run(ctx, 'probe', { task_id: task.task_id }, (result) => {
    const now = clock(true);
    task.duration_ms = (now[0] - started[0]) * 1000 + int((now[1] - started[1]) / 1000000);
    task.state = result.task_id === task.task_id ? 'succeeded' : result.error == 'timeout' ? 'timeout' : 'failed';
  });
}
