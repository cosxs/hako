'use strict';

import * as loop from 'uloop';
import * as fs from 'fs';
import { discard, uuid } from '../system/core.uc';

function millis() {
  const t = clock(true);
  return t[0] * 1000 + int(t[1] / 1000000);
}

export function application(ctx, store, dispatch) {
  const stats = { prepared: 0, discarded: 0, switches: 0, unchanged: 0, recoveries: 0 };
  let desired, enabled = false, phase = 'recovering', live = {}, failure;
  let job, prepared, timer, first, due, queued = false, closed, interrupted, reconcile = true;
  let restarts = [], force = false;
  function log(message) {
    if (!ctx.log) return;
    const t = localtime(), file = fs.open(ctx.log, 'a', 0600);
    if (!file) return;
    file.write(sprintf('%04d-%02d-%02d %02d:%02d:%02d %s\n', t.year, t.mon, t.mday, t.hour, t.min, t.sec, message));
    file.close();
  }
  let net, netError, networkTimer, networkPending = false, lastEvent, lastRefresh;
  stats.network_checks = 0;
  stats.network_changes = 0;

  function status() {
    return {
      enabled, running: !!live.pid, core_pid: live.pid ?? null, clash_api: live.mode ?? null,
      running_profile: live.profile ?? null, desired_generation: desired, applied_generation: live.applied ?? null,
      active_generation: job?.generation ?? prepared?.generation ?? null,
      apply_state: phase, error: failure ?? null, rollback: failure?.rollback ?? null,
      network: { ...(net ?? { managed: false, services: [], lan: [] }), error: netError ?? null, last_event: lastEvent ?? null,
        updated_at: lastRefresh ?? null, refreshing: networkPending || job?.kind == 'network' },
      stats
    };
  }

  function schedule(immediate) {
    const now = millis();
    // Configuration generations do not change for reload/restart. Remember
    // the request even while a network check or switch owns the worker.
    queued = true;
    first ??= now;
    due = immediate ? now : min(now + 500, first + 2000);
    if (!job) {
      phase = 'pending';
      timer.set(max(1, due - now));
    }
  }

  function observe(generation, on) {
    if (generation === desired && on === enabled) return;
    const startup = desired == null;
    desired = generation;
    enabled = on;
    failure = null;
    if (!enabled) force = false;
    // Private test buses never control the installed procd service.
    if (!ctx.live) { phase = 'stopped'; return; }
    // A save while already stopped only advances the stored generation.
    if (!enabled && phase == 'stopped' && !job && !live.pid) return;
    if (prepared) {
      discard(prepared.id);
      prepared = null;
      stats.discarded++;
    }
    schedule(startup || !enabled);
  }

  function finish(kind, target, result) {
    job = null;
    if (closed) return;
    const newer = target.generation != desired || queued;
    if (kind == 'network') {
      lastRefresh = time();
      netError = result.network_error ?? result.error;
      if (!newer && (netError || result.stale)) {
        if (!netError) netError = 'input_changed';
        if (!failure || failure.stage == 'network') {
          failure = { generation: desired, stage: 'network', code: netError };
          phase = 'failed';
        }
        return;
      }
    }
    if (result.network) {
      net = result.network;
      netError = null;
      lastRefresh = time();
      if (net.changed) stats.network_changes++;
    }
    if (result.stopped || result.failure?.rollback == 'failed') { net = null; netError = null; }
    if ((kind == 'prepare' && newer) || (result.stale && kind in ['prepare', 'activate'])) {
      if (target.force && enabled) force = true;
      discard(target.id);
      stats.discarded++;
    } else if (result.prepared && result.digest && kind == 'prepare') {
      target.digest = result.digest;
      target.profile = result.profile;
      target.router = result.router;
      prepared = target;
      timer.set(1);
      return;
    } else if (result.error) {
      if (kind == 'activate' || kind == 'reconcile') live = {};
      // procd can have accepted a switch even if its worker never replied.
      // Inspect the durable receipt and actual instance before reporting it.
      if (kind == 'activate' && enabled && result.error in ['worker_failed', 'timeout']) {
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
      live = { pid: result.pid, applied: result.applied, profile: result.profile, mode };
      failure = result.failure;
    }

    if (newer) {
      failure = null;
      phase = 'pending';
      timer.set(max(1, due - millis()));
      return;
    }
    if (result.stale) {
      failure = { generation: desired, stage: kind, code: 'input_changed' };
    }
    if (result.network_error) {
      netError = result.network_error;
      failure = { generation: desired, stage: 'network', code: netError };
    }
    if (kind != 'network' || result.network?.changed) {
      if (failure) log(sprintf('第 %d 代应用失败 (%s, %s)', desired, failure.code, failure.rollback));
      else if (result.stopped) log('代理已停止，已清理接管规则');
      else if (live.pid && live.applied === desired) log(sprintf('第 %d 代已生效，PID %d', desired, live.pid));
    }
    if (failure) phase = 'failed';
    else if (!enabled) phase = 'stopped';
    else if (live.pid && live.applied === desired) phase = 'applied';
    else if (kind == 'reconcile') schedule(true);
    else {
      phase = 'failed';
      failure = { generation: desired, stage: kind, code: 'unconfirmed' };
    }
  }

  function execute(kind, target) {
    target.kind = kind;
    job = target;
    target.cancel = dispatch(ctx, kind, { id: target.id, generation: target.generation, digest: target.digest, profile: target.profile, router: target.router, force: target.force, interrupted },
      (reply) => finish(kind, target, reply));
  }

  function advance() {
    if (closed || job || !ctx.live) return;
    const config = store();
    if (enabled && config.installing) { timer.set(300); return; }
    if (enabled && (config.saving || config.queued)) { timer.set(20); return; }
    queued = false;
    if (enabled && (config.error || config.desired_generation !== desired)) {
      failure = { generation: desired, stage: 'prepare', code: 'input_changed' };
      phase = 'failed';
      return;
    }
    const target = prepared ?? { id: uuid(), generation: desired };
    prepared = null;
    first = null;
    if (!enabled) {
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

  function refresh(reason) {
    if (!enabled || closed || !ctx.live) return false;
    lastEvent = reason;
    networkPending = true;
    networkTimer.set(300);
    return true;
  }

  networkTimer = loop.timer(-1, function() {
    if (closed || !enabled || !ctx.live) { networkPending = false; return; }
    if (job || prepared || store().installing || store().saving || phase == 'pending') { networkTimer.set(250); return; }
    networkPending = false;
    if (!live.pid || !net?.managed) return;
    stats.network_checks++;
    execute('network', { generation: desired });
  });
  timer = loop.timer(-1, advance);
  const watch = loop.interval(1000, function() {
    if (!enabled || job || !live.pid || store().installing) return;
    if (fs.readlink('/proc/' + live.pid + '/exe') == '/usr/bin/sing-box') return;
    live = {};
    const now = millis();
    restarts = filter(restarts, (t) => now - t < 60000);
    if (length(restarts) >= 3) {
      phase = 'failed';
      failure = { generation: desired, stage: 'recover', code: 'restart_limit' };
      return;
    }
    stats.recoveries++;
    push(restarts, now);
    reconcile = true;
    schedule(true);
  });

  return {
    status, observe, refresh,
    stop: function() {
      if (!ctx.live || enabled) return;
      failure = null;
      schedule(true);
    },
    reload: function(restart) {
      if (!enabled || !ctx.live) return;
      force = force || !!restart;
      if (prepared) {
        discard(prepared.id);
        prepared = null;
        stats.discarded++;
      }
      failure = null;
      schedule(true);
    },
    retry: function(req) {
      if (!ctx.live || !enabled || phase != 'failed') return req.reply({ error: 'not_retryable' });
      if (req.args.desired_generation !== desired) return req.reply({ error: 'revision_conflict' });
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
      if (job?.cancel) job.cancel();
      if (prepared) discard(prepared.id);
    }
  };
};
