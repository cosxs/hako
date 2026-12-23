'use strict';

import * as fs from 'fs';
import * as network from '../network/takeover.uc';
import * as core from './process.uc';
import { contents, hashes, lock_store, recover, replace, require_ok, state } from '../store/transaction.uc';
import { settings } from '../store/profile.uc';
import { active_profile, document, validate } from '../config/model.uc';

/**
 * @typedef {object} ApplyRequest
 * @property {integer} generation
 * @property {integer} [interrupted]
 * @property {string} [id]
 * @property {boolean} [force]
 * @property {string} [digest]
 * @property {object} [router]
 * @property {string} [profile]
 */

const root = '/etc/hako';
const history = 'recovery.json';

/**
 * @param {integer} generation
 * @param {boolean} enabled
 * @param {boolean} read
 */
function target(generation, enabled, read) {
  const lock = lock_store(root);
  recover();
  const current = state();
  const input = read ? contents() : null;
  const ok = !fs.stat(core.base + '/stopping') &&
    current?.desired_generation === generation && !!current?.enabled === enabled &&
    sprintf('%J', current.hashes) === sprintf('%J', hashes(input));
  const result = !ok ? null : read ? input : true;
  lock.close();
  return result;
}

// Also used by init on an explicit stop of the whole management service.
function stop() {
  network.before_stop();
  core.stop_core();
  network.down();
}

export function shutdown() {
  if (!fs.stat(core.base)) return;
  const lock = core.switch_lock();
  stop();
  core.prune(null);
  lock.close();
};

/** @param {exception|string} err */
function error_code(err) {
  const code = '' + err;
  return code in ['mode_failed','network_conflict','network_state','invalid_policy','invalid_mark','invalid_ipv6_prefix',
    'tun_not_ready','dns_not_ready','redirect_missing','tun_route_missing','policy_failed','policy_cleanup','policy_restore',
    'firewall_apply','firewall_check','firewall_cleanup','firewall_write','check_failed', 'service_conflict', 'core_missing', 'procd_failed', 'procd_unavailable',
    'core_unsupported', 'not_ready', 'stop_failed', 'invalid_run', 'interrupted']
    ? code : 'storage_error';
}

/**
 * @param {string} kind
 * @param {ApplyRequest} request
 * @param {string} job
 */
export function apply_job(kind, request, job) {
  const lock = core.switch_lock();
  const generation = request.generation;
  // A crashed core cannot release DNS redirects. Release them even if the
  // profile is damaged, without changing the user's enable flag.
  if (kind == 'cleanup') {
    require_ok(!core.instance()?.pid, 'service_conflict');
    stop();
    core.prune(null);
    const failure = { generation, stage: 'recover', code: 'restart_limit' };
    const path = root + '/' + history;
    try {
      const prior = fs.stat(path) ? document(fs.readfile(path)) : {};
      replace(path, { good: prior.good, failure });
    } catch (e) {
      warn('hako: unable to record restart limit\n');
    }
    return { stopped: true, failure };
  }
  if (kind == 'halt') {
    // Check the stop intent alone. A damaged JSON document must never
    // prevent an owned proxy from being stopped.
    const storeLock = lock_store(root);
    recover();
    const control = state();
    storeLock.close();
    if (control?.enabled || control?.desired_generation !== generation) return { stale: true };
    stop();
    core.prune(null);
    return { stopped: true };
  }
  const input = target(generation, true, kind == 'prepare');
  if (!input) return { stale: true };
  const record = fs.stat(history) ? document(fs.readfile(history)) : {};
  let active = core.instance();
  let good = record.good, net, mode;
  /**
   * @param {object} plan
   * @param {{mode: string}} router
   * @param {string} id
   */
  function install(plan, router, id) {
    stop();
    network.begin(plan, id);
    active = core.launch(id);
    require_ok(active, 'not_ready');
    mode = core.outbound_mode(active, router.mode);
    net = network.activate(plan, router, active);
  }
  function live() {
    return active && active.pid && good && active.id === good.id ? { pid: active.pid, id: active.id, applied: good.generation, profile: good.profile, network: net, mode } : {};
  }
  /** @param {{good: object, failure: object}} next */
  function publish(next) {
    // One durable pointer for the complete good plan and any rejected target.
    // It never overwrites a user's newer store revision.
    replace(history, next);
    good = next.good;
    core.prune(good?.id);
  }
  function restore() {
    if (!good || fs.stat(core.base + '/stopping') || !state()?.enabled) {
      stop();
      active = null;
      return false;
    }
    const id = core.uuid();
    const plan = good.plan;
    require_ok(plan, 'invalid_run');
    network.preflight(plan, good.router);
    core.build(plan, id);
    if (!state()?.enabled) return false;
    install(plan, good.router, id);
    good = { ...good, id };
    return true;
  }
  /**
   * @param {string} stage
   * @param {object|string} reason
   * @param {string} [rollback]
   */
  function fail(stage, reason, rollback) {
    const failure = { generation, stage, code: error_code(reason), rollback };
    publish({ good, failure });
    return { ...live(), failure };
  }

  if (kind == 'reconcile' || kind == 'network') {
    // A bus reconnect must not restart a crash loop. An explicit retry
    // goes through prepare/activate and replaces the failure receipt.
    if (!active?.pid && record.failure?.code == 'restart_limit' && record.failure.generation === generation)
      return { stopped: true, failure: record.failure };
    if (good && active?.id === good.id && core.ready(active)) {
      try {
        mode = core.outbound_mode(active, good.router.mode);
        net = network.activate(good.plan, good.router, active);
      }
      catch (e) {
        if (!(('' + e) in ['tun_not_ready', 'dns_not_ready', 'redirect_missing', 'tun_route_missing', 'network_conflict']))
          return { ...live(), network_error: error_code(e) };
      }
    }
    if (net) core.prune(good.id);
    else if (good) {
      try {
        require_ok(restore(), 'not_ready');
        publish({ good, failure: record.failure });
      } catch (e) {
        stop();
        active = null;
        return { failure: { generation, stage: 'recover', code: error_code(e), rollback: 'failed' } };
      }
    } else {
      stop();
      active = null;
      core.prune(null);
    }
    if (request.interrupted === generation && good?.generation !== generation && record.failure?.generation !== generation)
      return fail('activate', 'interrupted', active ? 'succeeded' : 'unavailable');
    return { ...live(), failure: record.failure?.generation === generation ? record.failure : null };
  }

  const id = request.id;
  if (kind == 'prepare') {
    try {
      if (type(input) != 'object') die('storage_error');
      const db = settings(job, input.settings);
      const profile = active_profile(db);
      const generated = validate(db, input, profile, true);
      const plan = generated.config;
      const router = db.get_all('hako', 'router') ?? {};
      router.mode = db.get('hako', 'main', 'mode') || plan.experimental?.clash_api?.default_mode || 'Rule';
      network.preflight(plan, router);
      if (!request.force && good && active?.id === good.id && sprintf('%J', plan) === sprintf('%J', good.plan) && core.ready(active)) {
        if (!target(generation, true, false)) return { stale: true };
        try {
          mode = core.outbound_mode(active, router.mode);
          net = network.activate(plan, router, active);
          publish({ good: { ...good, generation, profile, router } });
        } catch (e) {
          mode = core.outbound_mode(active, good.router.mode);
          net = network.activate(good.plan, good.router, active);
          return fail('network', e, 'succeeded');
        }
        return { ...live(), unchanged: true };
      }
      core.build(plan, id);
      return { prepared: true, digest: core.digest(id), profile, router };
    } catch (e) {
      core.discard(id);
      if (!target(generation, true, false)) return { stale: true };
      if (active && !core.ready(active)) active = null;
      return fail('check', e, 'not_needed');
    }
  }

  // Recheck under the file lock before switching. The lock is released for
  // startup and readiness, so another save can proceed during this operation.
  const router = request.router ?? die('invalid_run');
  if (!id) die('invalid_run');
  if (core.digest(id) !== request.digest) {
    core.discard(id);
    return fail('check', 'invalid_run', 'not_needed');
  }
  if (!target(generation, true, false)) return { stale: true };
  try {
    const plan = core.checked_plan(id);
    install(plan, router, id);
    if (!state()?.enabled || fs.stat(core.base + '/stopping')) {
      stop();
      return { stopped: true };
    }
    publish({ good: { generation, id, profile: request.profile, plan, router } });
    return live();
  } catch (e) {
    let rollback = good ? 'failed' : 'unavailable';
    try {
      if (restore()) rollback = 'succeeded';
    } catch (restore_error) {}
    if (rollback != 'succeeded') {
      stop();
      active = null;
    }
    return fail('activate', e, rollback);
  }
};
