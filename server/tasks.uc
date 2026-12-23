'use strict';

import * as loop from 'uloop';
import * as fs from 'fs';
import { uuid } from './core/process.uc';

/**
 * @typedef {object} ManagerContext
 * @property {string} dir
 * @property {string} root
 * @property {string} app
 * @property {string} worker
 * @property {boolean} live
 * @property {string|null} [log]
 * @property {object} tasks
 */

/**
 * @typedef {object} Task
 * @property {string} task_id
 * @property {string} state
 * @property {string} kind
 * @property {string} [error]
 * @property {string} [name]
 * @property {boolean} changed
 * @property {integer} [finished]
 */

const deadlines = {
  snapshot: 12000, verify: 12000, fetch: 28000, system: 32000, install: 600000,
  activate: 16000, reconcile: 16000, network: 16000, halt: 105000
};

// Keep public task state separate from requests, profile bodies and URLs.
// The startup task reports actual snapshot readiness, not a synthetic RPC.
/** @param {string} dir */
export function registry(dir) {
  const entries = {};
  /**
   * @param {string} kind
   * @param {string} [state]
   * @param {string} [id]
   */
  function create(kind, state, id) {
    id ??= uuid();
    const task = { task_id: id, kind, state: state || 'running' };
    entries[id] = task;
    return task;
  }
  const startup = create('startup');
  /**
   * @param {Task} task
   * @param {string|null} error
   * @param {{name: string, updated: boolean}} [result]
   */
  function finish(task, error, result) {
    task.state = error == 'timeout' ? 'timeout' : error ? 'failed' : 'succeeded';
    if (error && task.kind != 'install') task.error = error;
    if (result) {
      task.name = result.name;
      task.changed = !!result.updated;
    }
    if (task.task_id !== startup.task_id) task.finished = time();
  }
  /** @param {string} id */
  function status(id) {
    if (!exists(entries, id)) return null;
    const task = { ...entries[id] };
    delete task.finished;
    if (task.kind == 'install') {
      const path = dir + '/install-' + id + '.log';
      const file = fs.open(path);
      task.log = '';
      if (file) {
        file.seek(max(0, (fs.stat(path)?.size ?? 0) - 8192));
        task.log = file.read(8192) || '';
        file.close();
      }
    }
    return task;
  }
  const reap = loop.interval(30000, () => {
    for (let id in keys(entries)) {
      const task = entries[id];
      if (!task.finished || time() - task.finished <= 120) continue;
      if (task.kind == 'install') fs.unlink(dir + '/install-' + id + '.log');
      delete entries[id];
    }
  }) ?? die('timer_failed');
  return { startup, create, finish, status, close: () => reap.cancel() };
};

/** @param {string} job */
function cleanup(job) {
  for (let name in ['input', 'output', 'hako', 'delta/hako', 'package.apk', 'download', 'check.json', 'candidate.json', 'secret', 'tag', 'out', 'err', 'url', 'agent']) fs.unlink(job + '/' + name);
  fs.rmdir(job + '/delta');
  fs.rmdir(job);
}

// Each worker owns a single private directory. A successful exit alone is
// insufficient: uloop may also report code 0 for a signal exit.
/**
 * @param {ManagerContext} ctx
 * @param {string} kind
 * @param {object} request
 * @param {function} callback
 */
export function run(ctx, kind, request, callback) {
  const job = fs.mkdtemp(ctx.dir + '/job.XXXXXX');
  const input = sprintf('%J', request);
  let child, deadline, failure, cancelled = false;
  /** @param {integer} code */
  function finish(code) {
    child = null;
    if (deadline) deadline.cancel();
    let response;
    if (!code && !failure) {
      try { response = json(fs.readfile(job + '/output') ?? ''); } catch (e) {}
    }
    if (job) cleanup(job);
    if (!cancelled)
      callback(type(response) == 'object' ? response : { error: failure || 'worker_failed' });
  }
  /** @param {string} reason */
  function stop(reason) {
    if (!child || failure) return;
    failure = reason;
    cancelled = reason == 'cancelled';
    system(['/bin/kill', '-KILL', '' + child.pid()]);
  }
  if (job && fs.writefile(job + '/input', input) === length(input)) {
    const base = ctx.root;
    const app = ctx.app;
    const env = { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', HAKO_ROOT: ctx.root,
      HAKO_TEMPLATE_DIR: app + '/template', HAKO_TAILSCALE_ROOT: ctx.root + '/tailscale' };
    child = loop.process('/usr/bin/ucode', [ctx.worker, kind, job, base], env, finish);
  }
  if (!child) {
    // Never complete inline before the caller has recorded the task.
    deadline = loop.timer(1, () => finish(1));
    return () => { cancelled = true; };
  }
  const timeout = deadlines[kind] ?? 8000;
  deadline = loop.timer(timeout, () => stop('timeout'));
  return () => stop('cancelled');
};
