'use strict';

import * as loop from 'uloop';
import * as fs from 'fs';
import { run } from '../tasks.uc';

// Status and telemetry have separate budgets from configuration and apply.
// Never expose queued arguments or command output through task_status.
export function system_tasks(ctx, apply) {
  const active = {};
  let seq = 0, installer, install, rotation, day, closed = false;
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
  function summary(req, current) {
    const state = current();
    const stamp = sprintf('%J', [state.config.revision, state.core_pid, state.running_profile, install?.state]);
    if (cached?.key == stamp && clock(true)[0] - cached.at < 3)
      return req.reply({ ...cached.value, ...current() });
    if (length(pending) >= 32) return req.reply({ error: 'busy' });
    req.defer();
    push(pending, req);
    if (length(pending) != 1) return;
    query({ args: { running_profile: state.running_profile }, defer: function() {}, reply: function(result) {
      const waiting = pending;
      pending = [];
      if (!result.error) cached = { key: stamp, value: result, at: clock(true)[0] };
      const fresh = current();
      if (fresh.running_profile !== state.running_profile || fresh.core_pid !== state.core_pid) {
        for (let client in waiting) summary({ defer: function() {}, reply: function(out) { client.reply(out); } }, current);
        return;
      }
      const reply = result.error ? result : { ...result, ...fresh };
      for (let client in waiting) client.reply(reply);
    } }, 'status');
  }
  function rotate() {
    const now = localtime();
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
  const midnight = loop.interval(60000, rotate);
  rotate();
  return {
    query, summary,
    installing: () => !!installer,
    install: function(req) {
      const source = req.args.source;
      if (!ctx.live || !(source in ['github','upload'])) return req.reply({ error: 'invalid_source' });
      if (installer || apply.status().active_generation) return req.reply({ error: 'busy' });
      const id = req.args.upload_id;
      if (source == 'upload' && (!match(id ?? '', /^[0-9a-f]{32}$/) ||
          fs.lstat(ctx.dir + '/uploads/' + id + '.apk')?.type != 'file'))
        return req.reply({ error: 'invalid_upload' });
      install = ctx.tasks.create('install');
      installer = run(ctx, 'install', { source, id, task_id: install.task_id }, (result) => {
        installer = null;
        ctx.tasks.finish(install, result.ok ? null : (result.error || 'install_failed'));
        if (closed) return;
        if (result.ok) apply.reload(true);
      });
      req.reply({ task_id: install.task_id, state: install.state });
    },
    close: function() {
      closed = true;
      midnight.cancel();
      if (rotation) rotation();
      for (let id, stop in active) if (stop) stop();
    }
  };
};
