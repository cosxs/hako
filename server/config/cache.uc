'use strict';

import * as loop from 'uloop';
import { run } from '../tasks.uc';
import { subscriptions } from '../subscription/scheduler.uc';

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

/**
 * @typedef {object} ApplyScheduler
 * @property {function} status
 * @property {function} observe
 * @property {function} reload
 */

/**
 * @typedef {object} ConfigDelta
 * @property {array} changed
 * @property {object} [settings]
 * @property {string} [name]
 * @property {object} [row]
 * @property {string} revision
 * @property {integer} desired_generation
 */

// The active profile. The manager publishes complete snapshots only.
// Disk reads, UCI parsing, write transactions and recovery run in children.
/**
 * @param {ManagerContext} ctx
 * @param {ApplyScheduler} apply
 */
export function configuration(ctx, apply) {
  const readers = [], writes = [];
  let view, revision, generation, error, building, writing, confirming = false, closed = false;
  let epoch = 0, builds = 0, hits = 0, commits = 0, retries = 0;
  let warm, sources, sequence = 0;
  const lookups = {};

  function status() {
    return {
      state: error ? 'error' : view ? 'ready' : 'loading',
      revision, desired_generation: generation, error,
      building: !!building, saving: !!writing, queued: length(writes),
      builds, hits, commits
    };
  }

  // A missing view after a confirmed save does not block application. Only
  // an uncertain write needs a new disk snapshot before the next switch.
  function gate() {
    return { desired_generation: generation, error,
      saving: !!writing || length(writes) > 0 || (confirming && !error) };
  }

  /**
   * @param {{revision: string, desired_generation: integer, enabled: boolean}} reply
   * @param {string} [action]
   */
  function confirm(reply, action) {
    revision = reply.revision;
    generation = reply.desired_generation;
    confirming = false;
    error = null;
    apply.observe({ generation, enabled: reply.enabled, action });
  }

  /**
   * @param {array} queue
   * @param {RpcRequest} req
   * @param {object} [data]
   */
  function wait(queue, req, data) {
    if (length(queue) >= 16) return req.reply({ error: 'busy' });
    req.defer();
    const entry = { req, data };
    entry.timer = loop.timer(8500, function() {
      const i = index(queue, entry);
      if (i < 0) return;
      splice(queue, i, 1);
      req.reply({ error: 'busy' });
    });
    push(queue, entry);
  }

  /** @param {array} queue */
  function take(queue) {
    const entry = shift(queue);
    entry.timer.cancel();
    return entry;
  }

  /** @param {{profile: string, scope: string}} args */
  function project(args) {
    if (!view) return { error: error || 'snapshot_invalid' };
    if (args.profile && args.profile != view.name) return { error: 'revision_conflict', revision };
    if (args.scope == 'settings' && type(view.items) == 'array')
      return { revision, settings: view.settings, tun: filter(view.items, i =>
        i.kind == 'inbound' && i.value.type == 'tun' && i.extra.enabled && i.value.auto_route)[0]?.value };
    if (args.scope == 'groups') return view.groups;
    if (args.scope != 'profile') return { error: 'invalid_scope' };
    return view;
  }

  function deliver() {
    while (length(readers)) {
      const req = take(readers).req;
      req.reply(project(req.args));
    }
  }

  function invalidate() {
    epoch++;
    view = null;
    error = null;
    retries = 0;
  }

  /** @param {boolean} audit */
  function build(audit) {
    if (closed || writing || building || length(writes)) return;
    const base = epoch;
    building = run(ctx, audit && view ? 'audit' : 'snapshot', { revision }, function(reply) {
      building = null;
      if (closed) return;
      if (base != epoch || writing) {
        if (!view) warm?.set(1);
        return;
      }
      if (reply.unchanged && view && reply.revision === revision) return;
      const next = reply.snapshot;
      const valid = type(next?.items) == 'array' && type(next.name) == 'string' &&
        type(next.revision) == 'string' && length(next.revision) && next.revision === reply.revision &&
        next.desired_generation === reply.desired_generation && type(next.title) == 'string' &&
        length(next.items) === reply.count &&
        type(next.groups) == 'object' && type(next.settings) == 'object' &&
        !length(filter(next.items, i => type(i?.value) != 'object' || !i.id));
      if (!valid) {
        view = null;
        if ((!reply.error || reply.error == 'worker_failed') && !retries++) { warm?.set(50); return; }
        error = reply.error || 'snapshot_invalid';
      } else {
        view = next;
        confirm(reply);
        retries = 0;
        builds++;
      }
      if (ctx.tasks.startup.state == 'running')
        ctx.tasks.finish(ctx.tasks.startup, error);
      deliver();
    });
  }

  // Apply only projections from a confirmed commit on the current view.
  // Batch edits, reorders and metadata changes always rebuild the snapshot.
  /**
   * @param {{revision: string, scope: string}} input
   * @param {ConfigDelta} reply
   */
  function rebase(input, reply) {
    if (!view || input.revision !== view.revision || length(reply.changed) != 1) return false;
    if (input.scope == 'settings' && reply.changed[0] == 'settings' && reply.settings) {
      view.settings = reply.settings;
    } else if (input.scope == 'profile' && view.name === reply.name &&
               type(reply.row?.value) == 'object' && reply.changed[0] != 'settings') {
      const row = reply.row;
      if (!row) return false;
      const items = view.items;
      if (type(items) != 'array') return false;
      const i = index(map(items, item => item.kind == row.kind ? item.id : null), row.id);
      if (i < 0) return false;
      items[i] = row;
    } else return false;
    epoch++;
    view.revision = reply.revision;
    view.desired_generation = reply.desired_generation;
    return true;
  }

  function drain() {
    if (closed || writing) return;
    while (length(writes)) {
      const entry = take(writes);
      if (error && entry.data.action != 'stop') {
        entry.req.reply({ error });
        continue;
      }
      if (entry.data.job == 'save' && !confirming && revision && entry.data.revision !== revision) {
        entry.req.reply({ error: 'revision_conflict', revision });
        continue;
      }
      writing = run(ctx, entry.data.job, entry.data, function(reply) {
        writing = null;
        if (closed) return;
        if (reply.saved && reply.revision && type(reply.desired_generation) == 'int' && type(reply.changed) == 'array') {
          if (reply.revision !== revision || length(reply.changed)) {
            if (!rebase(entry.data, reply)) invalidate();
            commits++;
          }
          delete reply.settings;
          delete reply.row;
          confirm(reply, entry.data.action);
          for (let id in reply.downloads ?? [])
            sources?.enqueue({ method: 'group_update', profile: reply.name, id }, true);
          const applied = apply.status();
          reply.apply_state = applied.apply_state;
          reply.applied_generation = applied.applied_generation;
        } else if (!reply.recheck && (!reply.error || reply.error in ['worker_failed','storage_error','revision_conflict','timeout','recovery_failed'])) {
          invalidate();
          confirming = true;
          if (!reply.error) reply = { error: 'worker_failed' };
        }
        entry.req.reply(reply);
        drain();
      });
      return;
    }
    if (!view && !error) warm?.set(length(readers) ? 1 : 50);
  }

  /**
   * @param {string} kind
   * @param {object} data
   * @param {function} reply
   */
  function submit(kind, data, reply) {
    wait(writes, { reply, defer: function() {} }, { ...data, job: kind });
    drain();
  }
  sources = subscriptions(ctx, apply, submit);
  warm = loop.timer(1, () => build(false)) ?? die('timer_failed');
  const audit = loop.interval(30000, () => build(true)) ?? die('timer_failed');

  return {
    status, gate,
    /** @param {RpcRequest} req */
    control: function(req) {
      const action = req.args.action;
      if (action in ['reload','restart']) {
        if (!apply.status().enabled || req.args.desired_generation !== generation)
          return req.reply({ error: 'revision_conflict' });
        apply.reload(action == 'restart');
        return req.reply({ saved: true, desired_generation: generation });
      }
      if (!(action in ['start', 'stop']) || (!req.args.desired_generation && (action != 'stop' || generation)))
        return req.reply({ error: 'invalid_request' });
      wait(writes, req, { job: 'control', action, desired_generation: req.args.desired_generation });
      drain();
    },
    /** @param {RpcRequest} req */
    read: function(req) {
      if (view) {
        hits++;
        return req.reply(project(req.args));
      }
      if (error) return req.reply({ error });
      wait(readers, req);
      if (!building && !writing) warm?.set(1);
    },
    /** @param {RpcRequest} req */
    reload: function(req) {
      if (writing || length(writes)) return req.reply({ error: 'busy' });
      invalidate();
      wait(readers, req);
      warm?.set(1);
    },
    /**
     * @param {RpcRequest} req
     * @param {string} method
     */
    save: function(req, method) {
      const data = { ...req.args, method, job: 'save' };
      delete data.ubus_rpc_session;
      if (!data.revision || length(sprintf('%J', data)) > 1048576) return req.reply({ error: 'invalid_request' });
      if (method == 'config_save' && data.scope == 'profile' &&
          (type(data.ops) != 'array' || !length(data.ops) || length(data.ops) > 512))
        return req.reply({ error: 'invalid_request' });
      wait(writes, req, data);
      drain();
    },
    /**
     * @param {RpcRequest} req
     * @param {string} method
     */
    fetch: function(req, method) {
      const data = { ...req.args, method };
      delete data.ubus_rpc_session;
      req.reply(sources.enqueue(data));
    },
    /**
     * @param {RpcRequest} req
     * @param {string} method
     */
    query: function(req, method) {
      if (length(keys(lookups)) >= 8) return req.reply({ error: 'busy' });
      const data = { ...req.args, method };
      delete data.ubus_rpc_session;
      req.defer();
      const id = ++sequence;
      lookups[id] = run(ctx, 'query', data, function(reply) {
        delete lookups[id];
        if (!closed) req.reply(reply);
      });
    },
    close: function() {
      closed = true;
      sources.close();
      for (let id, cancel in lookups) if (cancel) cancel();
      warm?.cancel();
      audit.cancel();
      if (building) building();
      if (writing) writing();
      for (let queue in [readers, writes])
        while (length(queue)) take(queue);
    }
  };
};
