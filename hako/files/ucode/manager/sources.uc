'use strict';

import * as loop from 'uloop';
import * as fs from 'fs';
import { run } from './tasks.uc';
import { uuid } from '../system/core.uc';

// One network worker, independent of both the commit queue and application
// worker. Task records never include URLs, request headers or node data.
export function subscriptions(ctx, apply, submit) {
  const tasks = {}, queue = [], pending = {}, retries = {};
  let working, scan, closed = false;
  function finish(item, error, result) {
    item.state = error ? 'failed' : 'succeeded';
    item.error = error || null;
    item.changed = !!result?.updated;
    item.name = result?.name;
    item.finished = time();
    if (pending[item.key] == item.task_id) delete pending[item.key];
    if (error) retries[item.key] = time() + 300;
    else delete retries[item.key];
    fs.unlink(ctx.dir + '/source-' + item.task_id);
    delete item.req;
  }
  function publish(item, source) {
    submit('publish', { ...item.req, task: item.task_id, source }, function(reply) {
      working = null;
      if (reply.pending) {
        item.generation = reply.desired_generation;
        item.state = 'applying';
      } else finish(item, reply.message || reply.error, reply);
    });
  }
  function pump() {
    if (closed || working || !length(queue)) return;
    const item = shift(queue);
    item.state = 'downloading';
    working = run(ctx, 'fetch', { ...item.req, task: item.task_id }, function(reply) {
      if (closed) return;
      if (reply.error) {
        working = null;
        finish(item, reply.error);
        return;
      }
      item.state = 'publishing';
      publish(item, reply.source);
    });
  }
  function enqueue(req, replaced) {
    const key = req.method == 'remote' ? 'new:' + req.title : req.profile + '/' + (req.id ?? '');
    if (pending[key] && !replaced) return { task_id: pending[key], state: tasks[pending[key]].state };
    if (length(queue) >= 16 || length(keys(pending)) >= 16) return { error: 'busy' };
    const id = uuid();
    const item = { task_id: id, key, req, kind: req.method, state: 'queued' };
    tasks[id] = item;
    pending[key] = id;
    push(queue, item);
    pump();
    return { task_id: id, state: 'queued' };
  }
  function tick() {
    if (!length(keys(tasks))) return;
    const status = apply.status();
    for (let id in keys(tasks)) {
      const item = tasks[id];
      if (item.finished && time() - item.finished > 120) {
        delete tasks[id];
        continue;
      }
      if (item.state != 'applying') continue;
      if (!(status.apply_state in ['applied','failed','stopped'])) continue;
      item.state = 'settling';
      const ok = status.apply_state == 'applied' && status.running_profile === item.req.profile && status.applied_generation >= item.generation;
      submit('settle', { profile: item.req.profile, id: item.req.id, task: id, ok },
        (reply) => finish(item, reply.error || (!ok ? 'apply_failed' : null), { updated: ok, name: item.req.profile }));
    }
    pump();
  }
  function due() {
    if (closed || scan) return;
    scan = run(ctx, 'due', {}, function(reply) {
      scan = null;
      for (let src in reply.due ?? []) {
        const key = src.profile + '/' + (src.id ?? '');
        if (pending[key]) continue;
        const req = { profile: src.profile, id: src.id, method: src.id ? 'group_update' : 'profile_refresh' };
        if (src.pending) {
          tasks[src.pending] = { task_id: src.pending, kind: req.method, key, req, generation: src.generation, state: 'applying' };
          pending[key] = src.pending;
        } else if (!retries[key] || time() >= retries[key]) enqueue(req);
      }
    });
  }
  const timer = loop.interval(200, tick);
  const initial = loop.timer(1500, due);
  const periodic = loop.interval(60000, due);
  return {
    enqueue,
    status(id) {
      const item = tasks[id];
      if (!item) return null;
      return { task_id: id, kind: item.kind, state: item.state, error: item.error, name: item.name, changed: item.changed };
    },
    close() {
      closed = true;
      initial.cancel();
      periodic.cancel();
      timer.cancel();
      if (working) working();
      if (scan) scan();
      for (let id in tasks) fs.unlink(ctx.dir + '/source-' + id);
    }
  };
}
