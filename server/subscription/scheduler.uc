'use strict';

import * as loop from 'uloop';
import * as fs from 'fs';
import { run } from '../tasks.uc';

// One network worker, independent of both the commit queue and application
// worker. Task records never include URLs, request headers or node data.
export function subscriptions(ctx, apply, submit) {
  const tasks = {}, queue = [], pending = {}, retries = {};
  let working, scan, closed = false;
  function finish(item, error, result) {
    ctx.tasks.finish(item.task, error, result);
    delete tasks[item.task.task_id];
    if (pending[item.key] == item.task.task_id) delete pending[item.key];
    if (error) retries[item.key] = time() + 300;
    else delete retries[item.key];
    fs.unlink(ctx.dir + '/source-' + item.task.task_id);
    delete item.req;
  }
  function publish(item, source, checked, retries) {
    const input = { ...item.req, task: item.task.task_id, source, checked };
    item.task.state = 'publishing';
    submit('publish', input, function(reply) {
      if (closed) return;
      if (reply.recheck && retries < 3) {
        item.task.state = 'checking';
        working = run(ctx, 'verify', input, (result) => {
          if (closed) return;
          if (result.checked) publish(item, source, result.checked, retries + 1);
          else {
            working = null;
            finish(item, result.error || 'check_failed');
          }
        });
        return;
      }
      if (reply.recheck) reply.error = 'source_changed';
      working = null;
      if (reply.pending) {
        item.generation = reply.desired_generation;
        item.task.state = 'applying';
      } else finish(item, reply.message || reply.error, reply);
    });
  }
  function pump() {
    if (closed || working || !length(queue)) return;
    const item = shift(queue);
    item.task.state = 'downloading';
    working = run(ctx, 'fetch', { ...item.req, task: item.task.task_id }, function(reply) {
      if (closed) return;
      if (reply.error) {
        working = null;
        finish(item, reply.error);
        return;
      }
      publish(item, reply.source, null, 0);
    });
  }
  function enqueue(req, replaced) {
    const key = req.method == 'remote' ? 'new:' + req.title : req.profile + '/' + (req.id ?? '');
    if (pending[key] && !replaced) return { task_id: pending[key], state: tasks[pending[key]].task.state };
    if (length(queue) >= 16 || length(keys(pending)) >= 16) return { error: 'busy' };
    const task = ctx.tasks.create(req.method, 'queued');
    const id = task.task_id;
    const item = { task, key, req };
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
      if (item.task.state != 'applying') continue;
      if (!(status.apply_state in ['applied','failed','stopped'])) continue;
      item.task.state = 'settling';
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
          tasks[src.pending] = { task: ctx.tasks.create(req.method, 'applying', src.pending), key, req, generation: src.generation };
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
    close: function() {
      closed = true;
      initial.cancel();
      periodic.cancel();
      timer.cancel();
      if (working) working();
      if (scan) scan();
      for (let id in tasks) fs.unlink(ctx.dir + '/source-' + id);
    }
  };
};
