'use strict';

import * as loop from 'uloop';
import * as fs from 'fs';
import { run } from './tasks.uc';
import { uuid } from '../system/core.uc';

// Status and telemetry have separate budgets from configuration and apply.
// Never expose queued arguments or command output through task_status.
export function system_tasks(ctx, apply) {
  const active = {};
  let seq = 0, installer, install, rotation, day, closed = false;
  function query(req, method) {
    if (!ctx.live || length(keys(active)) >= 12) return req.reply({ error: 'busy' });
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
    const stamp = sprintf('%J', [state.config.revision, state.core_pid, install?.state]);
    if (cached?.key == stamp && clock(true)[0] - cached.at < 3)
      return req.reply({ ...cached.value, ...current() });
    if (length(pending) >= 32) return req.reply({ error: 'busy' });
    req.defer();
    push(pending, req);
    if (length(pending) != 1) return;
    query({ args: {}, defer() {}, reply(result) {
      const waiting = pending;
      pending = [];
      if (!result.error) cached = { key: stamp, value: result, at: clock(true)[0] };
      const reply = result.error ? result : { ...result, ...current() };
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
    install(req) {
      const source = req.args.source;
      if (!ctx.live || !(source in ['github','upload'])) return req.reply({ error: 'invalid_source' });
      if (installer || apply.status().active_generation) return req.reply({ error: 'busy' });
      const id = req.args.upload_id;
      if (source == 'upload' && (!match(id ?? '', /^[0-9a-f]{32}$/) ||
          fs.lstat(ctx.dir + '/uploads/' + id + '.apk')?.type != 'file'))
        return req.reply({ error: 'invalid_upload' });
      install = { task_id: uuid(), kind: 'install', state: 'running' };
      fs.unlink(ctx.dir + '/install.log');
      installer = run(ctx, 'install', { source, id }, (result) => {
        installer = null;
        install.state = result.ok ? 'succeeded' : 'failed';
        if (result.ok) apply.reload(true);
      });
      req.reply({ task_id: install.task_id, state: install.state });
    },
    status(id) {
      if (!install || install.task_id !== id) return null;
      const file = fs.open(ctx.dir + '/install.log');
      let log = '';
      if (file) {
        file.seek(max(0, fs.stat(ctx.dir + '/install.log').size - 8192));
        log = file.read(8192) || '';
        file.close();
      }
      return { ...install, log };
    },
    close() {
      closed = true;
      midnight.cancel();
      if (rotation) rotation();
      for (let id, stop in active) if (stop) stop();
    }
  };
}
