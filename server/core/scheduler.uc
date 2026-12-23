'use strict';

import * as loop from 'uloop';
import * as fs from 'fs';
import { CORE, discard, uuid } from './process.uc';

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
 * @typedef {object} ApplyTarget
 * @property {integer} generation
 * @property {string} [id]
 * @property {boolean} [force]
 * @property {string} [digest]
 * @property {string} [profile]
 * @property {object} [router]
 * @property {string} kind
 * @property {function} [cancel]
 */

/**
 * @typedef {object} ApplyResult
 * @property {string} [id]
 * @property {string} [network_error]
 * @property {string} [error]
 * @property {boolean} [stale]
 * @property {object} [network]
 * @property {boolean} [stopped]
 * @property {object} [failure]
 * @property {boolean} [prepared]
 * @property {string} [digest]
 * @property {string} [profile]
 * @property {object} [router]
 * @property {boolean} [unchanged]
 * @property {object} [mode]
 * @property {integer} [pid]
 * @property {integer} [applied]
 */

function millis() {
  const t = clock(true);
  return t[0] * 1000 + int(t[1] / 1000000);
}

/**
 * @param {ManagerContext} ctx
 * @param {function} store
 * @param {function} dispatch
 */
export function application(ctx, store, dispatch) {
  const stats = { prepared: 0, discarded: 0, switches: 0, unchanged: 0, recoveries: 0 };
  const desired = { enabled: false };
  let phase = 'recovering', live = {}, failure;
  let job, prepared, timer, first, due, queued = false, closed, interrupted, reconcile = true;
  let restarts = [], force = false;
  /** @param {string} message */
  function log(message) {
    if (!ctx.log) return;
    const t = localtime();
    if (!t) return;
    const file = fs.open(ctx.log, 'a', 0600);
    if (!file) return;
    file.write(sprintf('%04d-%02d-%02d %02d:%02d:%02d %s\n', t.year, t.mon, t.mday, t.hour, t.min, t.sec, message));
    file.close();
  }
  let net, netError, networkTimer, networkPending = false, lastEvent, lastRefresh;
  stats.network_checks = 0;
  stats.network_changes = 0;

  /** @param {object|null} active */
  function network_status(active) {
    return {
      ...(net ?? { managed: false, services: [], lan: [] }),
      error: netError ?? null, last_event: lastEvent ?? null, updated_at: lastRefresh ?? null,
      refreshing: networkPending || active?.kind == 'network'
    };
  }

  function status() {
    return {
      enabled: desired.enabled, running: !!live.pid, core_pid: live.pid ?? null, clash_api: live.mode ?? null,
      running_profile: live.profile ?? null, desired_generation: desired.generation, applied_generation: live.applied ?? null,
      active_generation: job?.generation ?? prepared?.generation ?? null,
      apply_state: phase, error: failure ?? null, rollback: failure?.rollback ?? null,
      network: network_status(job),
      stats
    };
  }

  /** @param {boolean} immediate */
  function schedule(immediate) {
    const now = millis();
    // Configuration generations do not change for reload/restart. Remember
    // the request even while a network check or switch owns the worker.
    queued = true;
    first ??= now;
    due = immediate ? now : min(now + 500, first + 2000);
    // A network audit keeps the previous terminal phase until an edit is
    // queued. Its completion will arm the timer for the new generation.
    if (!job || job.kind == 'network') phase = 'pending';
    if (!job) timer?.set(max(1, due - now));
  }

  // A queued restart must survive a superseded precheck.
  /** @param {ApplyTarget} [candidate] */
  function discard_candidate(candidate) {
    const old = candidate ?? prepared;
    if (!old) return;
    if (old.force && desired.enabled) force = true;
    if (old.id) discard(old.id);
    if (!candidate) prepared = null;
    stats.discarded++;
  }

  /** @param {boolean} [restart] */
  function reload(restart) {
    if (!desired.enabled || !ctx.live) return;
    force = force || !!restart;
    discard_candidate();
    failure = null;
    schedule(true);
  }

  /** @param {{generation: integer, enabled: boolean, action: string}} target */
  function observe(target) {
    const generation = target.generation, on = target.enabled;
    if (generation === desired.generation && on === desired.enabled) {
      if (!ctx.live || phase != 'failed') return;
      if (target.action == 'start' && on) return reload(true);
      const resume = failure?.stage == 'prepare' && failure?.code == 'input_changed';
      if (!resume && !(target.action == 'stop' && !on)) return;
      failure = null;
      schedule(true);
      return;
    }
    const startup = desired.generation == null;
    desired.generation = generation;
    desired.enabled = on;
    failure = null;
    if (!desired.enabled) force = false;
    // Private test buses never control the installed procd service.
    if (!ctx.live) { phase = 'stopped'; return; }
    // A save while already stopped only advances the stored generation.
    if (!desired.enabled && phase == 'stopped' && !job && !live.pid) return;
    discard_candidate();
    schedule(startup || !desired.enabled);
  }

  /**
   * @param {string} kind
   * @param {ApplyTarget} target
   * @param {ApplyResult} result
   */
  function finish(kind, target, result) {
    job = null;
    if (closed) return;
    const newer = target.generation != desired.generation || queued;
    if (kind == 'cleanup' && result.error) netError = result.error;
    if (kind == 'network') {
      lastRefresh = time();
      netError = result.network_error ?? result.error;
      if (!newer && (netError || result.stale)) {
        if (!netError) netError = 'input_changed';
        if (!failure || failure.stage == 'network') {
          failure = { generation: desired.generation, stage: 'network', code: netError };
          phase = 'failed';
        }
        return;
      }
    }
    if (result.network) {
      net = result.network;
      netError = null;
      lastRefresh = time();
      if (net?.changed) stats.network_changes++;
    }
    if (result.stopped || result.failure?.rollback == 'failed') { net = null; netError = null; }
    if ((kind == 'prepare' && newer) || (result.stale && kind in ['prepare', 'activate'])) {
      discard_candidate(target);
    } else if (result.prepared && result.digest && kind == 'prepare') {
      target.digest = result.digest;
      target.profile = result.profile;
      target.router = result.router;
      prepared = target;
      timer?.set(1);
      return;
    } else if (result.error) {
      if (kind == 'activate' || kind == 'reconcile') live = {};
      // procd can have accepted a switch even if its worker never replied.
      // Inspect the durable receipt and actual instance before reporting it.
      if (kind == 'activate' && desired.enabled && result.error in ['worker_failed', 'timeout']) {
        interrupted = target.generation;
        reconcile = true;
        schedule(true);
        return;
      }
      failure = { generation: target.generation, stage: kind, code: result.error, rollback: 'unknown' };
    } else if (!result.stale) {
      if (result.unchanged) stats.unchanged++;
      // A failed precheck can still report the unchanged running instance.
      // Never carry its controller into a stopped or replacement instance.
      const mode = result.mode ?? (result.pid && result.pid === live.pid ? live.mode : null);
      live = { pid: result.pid, id: result.id, applied: result.applied, profile: result.profile, mode };
      failure = result.failure;
    }

    if (newer) {
      failure = null;
      phase = 'pending';
      timer?.set(max(1, due - millis()));
      return;
    }
    if (result.stale) {
      failure = { generation: desired.generation, stage: kind, code: 'input_changed' };
    }
    if (result.network_error) {
      netError = result.network_error;
      failure = { generation: desired.generation, stage: 'network', code: netError };
    }
    if (kind != 'network' || result.network?.changed) {
      if (failure?.code == 'restart_limit') log('内核连续退出，已撤销接管并暂停自动重启');
      else if (failure) log(sprintf('第 %d 代应用失败 (%s, %s)', target.generation, failure.code, failure.rollback));
      else if (result.stopped) log('代理已停止，已清理接管规则');
      else if (live.pid && live.applied === desired.generation) log(sprintf('第 %d 代已生效，PID %d', target.generation, live.pid));
    }
    if (failure) phase = 'failed';
    else if (!desired.enabled) phase = 'stopped';
    else if (live.pid && live.applied === desired.generation) phase = 'applied';
    else if (kind == 'reconcile') schedule(true);
    else {
      phase = 'failed';
      failure = { generation: desired.generation, stage: kind, code: 'unconfirmed' };
    }
  }

  /**
   * @param {string} kind
   * @param {ApplyTarget} target
   */
  function execute(kind, target) {
    target.kind = kind;
    job = target;
    target.cancel = dispatch(ctx, kind, { id: target.id, generation: target.generation, digest: target.digest, profile: target.profile, router: target.router, force: target.force, interrupted },
      (reply) => finish(kind, target, reply));
  }

  function advance() {
    if (closed || job || !ctx.live) return;
    const config = store();
    if (desired.enabled && config.installing) { timer?.set(300); return; }
    if (desired.enabled && config.saving) { timer?.set(20); return; }
    queued = false;
    first = null;
    if (desired.enabled && (config.error || config.desired_generation !== desired.generation)) {
      discard_candidate();
      failure = { generation: desired.generation, stage: 'prepare', code: 'input_changed' };
      phase = 'failed';
      return;
    }
    const target = prepared ?? { id: uuid(), generation: desired.generation };
    prepared = null;
    if (!desired.enabled) {
      phase = 'stopping';
      interrupted = null;
      reconcile = false;
      execute('halt', target);
    } else if (reconcile) {
      phase = 'recovering';
      reconcile = false;
      execute('reconcile', target);
      interrupted = null;
    } else if (target.digest) {
      phase = 'applying';
      live = {};
      stats.switches++;
      execute('activate', target);
    } else {
      phase = 'checking';
      stats.prepared++;
      target.force = force;
      force = false;
      execute('prepare', target);
    }
  }

  /** @param {string} reason */
  function refresh(reason) {
    if (!desired.enabled || closed || !ctx.live) return false;
    lastEvent = reason;
    networkPending = true;
    networkTimer?.set(300);
    return true;
  }

  networkTimer = loop.timer(-1, function() {
    if (closed || !desired.enabled || !ctx.live) { networkPending = false; return; }
    const config = store();
    if (job || prepared || config.installing || config.saving || phase == 'pending') { networkTimer?.set(250); return; }
    networkPending = false;
    if (!live.pid || !net?.managed) return;
    stats.network_checks++;
    execute('network', { generation: desired.generation });
  }) ?? die('timer_failed');
  timer = loop.timer(-1, advance) ?? die('timer_failed');
  const watch = loop.interval(1000, function() {
    if (!desired.enabled || job || prepared || queued || !live.pid || store().installing) return;
    if (fs.readlink('/proc/' + live.pid + '/exe') == CORE) return;
    live = {};
    const now = millis();
    restarts = filter(restarts, (t) => now - t < 60000);
    if (length(restarts) >= 3) {
      phase = 'stopping';
      execute('cleanup', { generation: desired.generation });
      return;
    }
    stats.recoveries++;
    push(restarts, now);
    reconcile = true;
    schedule(true);
  }) ?? die('timer_failed');

  return {
    status, observe, refresh, reload,
    // Use the actual instance, including after a rollback to an earlier plan.
    running: () => live.mode ? live : null,
    /** @param {{args: object, reply: function, defer: function}} req */
    retry: function(req) {
      if (!ctx.live || !desired.enabled || phase != 'failed') return req.reply({ error: 'not_retryable' });
      if (req.args.desired_generation !== desired.generation) return req.reply({ error: 'revision_conflict' });
      failure = null;
      restarts = [];
      schedule(true);
      req.reply(status());
    },
    close: function() {
      closed = true;
      networkTimer.cancel();
      timer.cancel();
      watch.cancel();
      if (job && job.cancel) job.cancel();
      discard_candidate();
    }
  };
};
