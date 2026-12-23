'use strict';

import * as loop from 'uloop';
import * as fs from 'fs';
import { run } from '../tasks.uc';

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
 * @typedef {object} RpcRequest
 * @property {object} args
 * @property {function} reply
 * @property {function} defer
 */

// Status and telemetry have separate budgets from configuration and apply.
// Never expose queued arguments or command output through task_status.
/**
 * @param {ManagerContext} ctx
 * @param {{status: function, reload: function}} apply
 * @param {{task: object, cancel: function, apply: object}} installation
 */
export function system_tasks(ctx, apply, installation) {
  const active = {};
  installation.apply = apply;
  let seq = 0, rotation, day, closed = false;
  /**
   * @param {RpcRequest} req
   * @param {string} method
   */
  function query(req, method) {
    if ((!ctx.live && !(method in ['router_options','upstream_dns','wireguard_keypair'])) || length(keys(active)) >= 12) return req.reply({ error: 'busy' });
    const id = ++seq;
    const args = { ...req.args };
    delete args.ubus_rpc_session;
    req.defer();
    active[id] = run(ctx, 'system', { method, args }, (out) => {
      delete active[id];
      if (!closed) req.reply(out);
    });
  }
  // One in-flight worker for concurrent dashboard requests. Never cache
  // the application state, generation or the real PID from the manager.
  let cached, pending = [];
  /**
   * @param {RpcRequest} req
   * @param {function} current
   */
  function summary(req, current) {
    const state = current();
    const stamp = sprintf('%J', [state.config.revision, state.core_pid, state.running_profile, installation.task?.state]);
    if (cached && cached.key == stamp && clock(true)[0] - cached.at < 3)
      return req.reply({ ...cached.value, ...current() });
    if (length(pending) >= 32) return req.reply({ error: 'busy' });
    req.defer();
    push(pending, req);
    if (length(pending) != 1) return;
    /** @param {{error: string}} result */
    function deliver(result) {
      const waiting = pending;
      pending = [];
      if (!result.error) cached = { key: stamp, value: result, at: clock(true)[0] };
      const fresh = current();
      if (fresh.running_profile !== state.running_profile || fresh.core_pid !== state.core_pid) {
        for (let client in waiting) summary({ defer: function() {}, reply: /** @param {object} out */ function(out) { client.reply(out); } }, current);
        return;
      }
      const reply = result.error ? result : { ...result, ...fresh };
      for (let client in waiting) client.reply(reply);
    }
    query({ args: { running_profile: state.running_profile }, defer: function() {}, reply: deliver }, 'status');
  }
  function rotate() {
    const now = localtime();
    if (!now) return;
    if (ctx.live)
      for (let name in fs.lsdir(ctx.dir + '/uploads') ?? []) {
        const path = ctx.dir + '/uploads/' + name;
        if (match(name, /^[0-9a-f]{32}[.]apk$/) && fs.lstat(path)?.mtime < time() - 3600) fs.unlink(path);
      }
    const today = now.year * 1000 + now.yday;
    if (!ctx.live || rotation || day == today) return;
    rotation = run(ctx, 'rotate', {}, (out) => {
      rotation = null;
      if (out.ok) day = today;
    });
  }
  const midnight = loop.interval(60000, rotate) ?? die('timer_failed');
  rotate();
  return {
    query, summary,
    installing: () => !!installation.cancel,
    /** @param {RpcRequest} req */
    install: function(req) {
      const source = req.args.source;
      if (!ctx.live || !(source in ['github','upload'])) return req.reply({ error: 'invalid_source' });
      if (installation.cancel || apply.status().active_generation) return req.reply({ error: 'busy' });
      const id = req.args.upload_id;
      if (source == 'upload' && (type(id) != 'string' || !match(id, /^[0-9a-f]{32}$/) ||
          fs.lstat(ctx.dir + '/uploads/' + id + '.apk')?.type != 'file'))
        return req.reply({ error: 'invalid_upload' });
      const task = ctx.tasks.create('install');
      installation.task = task;
      installation.cancel = run(ctx, 'install', { source, id, task_id: task.task_id }, (result) => {
        installation.cancel = null;
        ctx.tasks.finish(task, result.ok ? null : (result.error || 'install_failed'));
        if (result.ok) installation.apply?.reload(true);
      });
      req.reply({ task_id: task.task_id, state: task.state });
    },
    close: function() {
      closed = true;
      installation.apply = null;
      midnight.cancel();
      if (rotation) rotation();
      for (let id, stop in active) if (stop) stop();
    }
  };
};
