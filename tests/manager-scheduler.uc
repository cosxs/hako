// No real network or service operations. Drive the actual scheduler through
// a fake worker, including requests received during an existing job.
'use strict';
import * as loop from 'uloop';
import { application } from '../server/core/scheduler.uc';
import { created } from '../server/network/takeover.uc';

/**
 * @param {boolean} ok
 * @param {string} message
 */
function check(ok, message) { if (!ok) die(message); }
const rules = {
  plan: { redirect: true, priority: 9000, route_table: 2022, fallback: 32768,
    input_mark: '0x2023', output_mark: '0x2024', reset_mark: '0x2025' },
  baseline: { '-4': ['9001:\tfrom all fwmark 0x2023 lookup 2022'] }
};
const guard = '32767:\tfrom all uidrange 453-453 unreachable';
const owned = created(rules, '-4', [
  ...rules.baseline['-4'], '9003:\tfrom 203.0.113.29 lookup 17631',
  '32768:\tfrom all lookup 2022', '9002:\tfrom all nop',
  '32767:\tfrom all uidrange 100-100 unreachable', guard
], [['-4','32767','453-453']]);
check(length(owned) == 1 && owned[0] === guard, 'claimed a foreign rule');

loop.init();
const store = { desired_generation: 1, installing: false };
let app;
const log = [];
/**
 * @param {object} ctx
 * @param {string} kind
 * @param {{force: boolean}} args
 * @param {function} done
 */
function worker(ctx, kind, args, done) {
  push(log, kind);
  const online = { pid: 123, applied: 1, profile: 'default', network: { managed: true } };
  const task = loop.timer(2, () => {
    if (!app) die('scheduler not initialized');
    if (kind == 'reconcile') {
      done(online);
      app.refresh('audit');
    } else if (kind == 'network') {
      app.reload(true);
      check(app.status().apply_state == 'pending', 'network audit exposed a stale terminal state');
      app.reload(false);
      done(online);
    } else if (kind == 'prepare') {
      check(!!args.force, 'lost restart during audit');
      done(online);
      store.installing = true;
      store.desired_generation++;
      app.observe({ generation: 2, enabled: false });
    } else if (kind == 'halt') {
      done({ stopped: true });
      loop.end();
    } else die('unexpected worker ' + kind);
  }) ?? die('timer allocation failed');
  return () => task.cancel();
}
app = application({ live: true }, () => store, worker);
const timeout = loop.timer(2500, () => loop.end()) ?? die('timer allocation failed');
app.observe({ generation: 1, enabled: true });
loop.run();
check(join(',', log) == 'reconcile,network,prepare,halt', 'unexpected scheduling ' + join(',', log));
check(app.status().apply_state == 'stopped', 'stop blocked behind download');
timeout.cancel();
app.close();

// A second write lost its reply while generation 2 was being prepared.
// A failed cache read must release that candidate, then resume the same
// generation once it has been confirmed, without retrying a bad config.
const pending = { desired_generation: 1 };
const calls = [];
let resume, checkAgain;
/**
 * @param {object} ctx
 * @param {string} kind
 * @param {{generation: integer}} args
 * @param {function} done
 */
function interrupted_save(ctx, kind, args, done) {
  push(calls, kind);
  const task = loop.timer(1, () => {
    if (!app) die('scheduler not initialized');
    const online = { pid: 123, applied: args.generation, profile: 'default' };
    if (kind == 'reconcile') {
      done(online);
      pending.desired_generation = 2;
      app.observe({ generation: 2, enabled: true });
    } else if (kind == 'prepare' && length(calls) == 2) {
      pending.error = 'worker_failed';
      done({ prepared: true, digest: 'old' });
      resume = loop.timer(40, () => {
        if (!app) die('scheduler closed');
        check(!app.status().active_generation, 'unconfirmed candidate retained');
        delete pending.error;
        app.observe({ generation: 2, enabled: true });
      });
    } else if (kind == 'prepare') {
      done({ prepared: true, digest: 'current' });
    } else if (kind == 'activate') {
      done(online);
      app.observe({ generation: 2, enabled: true });
      checkAgain = loop.timer(20, () => loop.end());
    } else die('unexpected task ' + kind);
  }) ?? die('timer allocation failed');
  return () => task.cancel();
}
app = application({ live: true }, () => pending, interrupted_save);
const deadline = loop.timer(2400, () => loop.end()) ?? die('timer allocation failed');
app.observe({ generation: 1, enabled: true });
loop.run();
check(join(',', calls) == 'reconcile,prepare,prepare,activate', 'did not resume pending apply');
check(app.status().applied_generation == 2 && app.status().apply_state == 'applied', 'wrong generation');
deadline.cancel();
resume?.cancel();
checkAgain?.cancel();
app.close();
loop.done();
print('scheduler: rule ownership, restart during audit, stop during install passed\n');
