#!/usr/bin/ucode
// Only run in a disposable guest. Changes NTP and the local API port,
// deliberately breaks a candidate, stops and restarts the proxy.
'use strict';
import * as fs from 'fs';
import * as socket from 'socket';
import { connect } from 'ubus';

const dir = '/var/run/hako/run/';
const ns = fs.readlink('/proc/self/ns/net');
if (ARGV[0] != '--disposable') die('requires --disposable and a dedicated test VM');
const bus = connect(null, 10) ?? die('ubus connection failed');
const scope = { scope: 'profile', profile: 'default' };
/**
 * @param {boolean} ok
 * @param {string} error
 */
function check(ok, error) { if (!ok) die(error); }
/**
 * @param {string} method
 * @param {object} [args]
 */
function call(method, args) {
  const r = bus.call('luci.hako', method, args ?? {}) ?? die(method + ' failed');
  check(method == 'apply_status' || !r.error, method + ' failed: ' + r?.error);
  return r;
}
function status() { return call('apply_status'); }
/**
 * @param {string} phase
 * @param {integer} [generation]
 */
function wait_state(phase, generation) {
  for (let i = 0; i < 240; i++) {
    const s = status();
    if (s.desired_generation == generation && s.apply_state == phase) return s;
    sleep(50);
  }
  die('timeout ' + phase + ': ' + sprintf('%J', status()));
}
function read() { return call('config_read', scope); }
const initial = read();
check(initial.items[0].value.interval == '30m' && initial.items[0].value.enabled === false &&
  !('inet4_bind_address' in initial.items[0].value), 'requires default NTP settings');
let revision = initial.revision;
/**
 * @param {object} value
 * @param {array} [unset]
 * @param {integer} [port]
 */
function save(value, unset, port) {
  const r = call('config_save', { ...scope, revision, ops: [
    { kind: 'ntp', id: 'ntp', action: 'set', value, unset: unset ?? [] },
    ...(port ? [{ kind: 'clash_api', id: 'clash_api', action: 'set', value: { external_controller: '127.0.0.1:' + port } }] : [])
  ] });
  check(r.saved && r.revision != revision, 'save was not committed');
  revision = r.revision;
  return r.desired_generation;
}
/** @param {integer} n */
function interval(n) { return save({ interval: n + 'm' }); }
/** @param {string} action */
function control(action) {
  const r = call('service_control', { action, desired_generation: status().desired_generation });
  revision = r.revision;
  return r.desired_generation;
}
/**
 * @param {{core_pid: integer, network: object}} s
 * @param {integer} n
 */
function verify(s, n) {
  const inst = bus.call('service', 'list', { name: 'hako-core' })['hako-core'].instances.core;
  check(inst.pid == s.core_pid && fs.readlink('/proc/' + inst.pid + '/ns/net') == ns, 'wrong process');
  const path = inst.command[3];
  if (type(path) != 'string' || index(path, dir) != 0) die('wrong runtime path');
  const raw = fs.readfile(path) ?? die('runtime config missing');
  let doc;
  try { doc = json(raw); } catch (e) { die('invalid runtime config'); }
  const inbounds = doc.inbounds;
  if (type(inbounds) != 'array') die('missing inbounds');
  check(length(filter(inbounds, v => v.type == 'tun' && v.auto_route)) == 1 &&
    length(filter(inbounds, v => v.tag == 'dns-in')) == 1 && s.network.managed &&
    doc.ntp.interval == n + 'm' && doc.experimental.cache_file.enabled, 'wrong runtime');
}
const opened = status().enabled;
if (!opened) control('start');
let st = wait_state('applied', status().desired_generation);
verify(st, 30);
const originalPid = st.core_pid;
call('service_control', { action: 'reload', desired_generation: st.desired_generation });
const reloaded = wait_state('applied', st.desired_generation);
check(reloaded.core_pid == originalPid && reloaded.stats.unchanged > st.stats.unchanged,
  'identical plan restarted the core');
print('identical configuration kept the running instance\n');
const before = st.stats;
let gen;
for (let i = 0; i < 10; i++) gen = interval(31 + i);
st = wait_state('applied', gen);
verify(st, 40);
check(st.stats.switches - before.switches == 1, 'burst caused multiple switches');
printf('10 commits, %d preparations, 1 switch\n', st.stats.prepared - before.prepared);

const prev = st;
gen = interval(41);
wait_state('checking', gen);
gen = interval(42);
st = wait_state('applied', gen);
check(st.stats.discarded > prev.stats.discarded && st.stats.switches == prev.stats.switches + 1, 'old candidate launched');
verify(st, 42);
print('superseded precheck discarded\n');

const good = st;
gen = save({ inet4_bind_address: 'invalid' });
st = wait_state('failed', gen);
check(st.error.code == 'check_failed' && st.rollback == 'not_needed' &&
  st.core_pid == good.core_pid && st.applied_generation == good.applied_generation, 'precheck protection');
verify(st, 42);
print('invalid candidate kept old PID\n');

const occupied = socket.listen('127.0.0.1', 0) ?? die('unable to inject port collision');
gen = save({ interval: '43m' }, ['inet4_bind_address'], (occupied.sockname() ?? die('missing listen address')).port);
st = wait_state('failed', gen);
occupied.close();
check(st.error.code == 'not_ready' && st.rollback == 'succeeded' && st.core_pid != good.core_pid &&
  st.applied_generation == good.applied_generation && read().items[0].value.interval == '43m', 'wrong rollback result');
verify(st, 42);
print('port collision restored previous runtime without losing saved edit\n');
const stale = bus.call('luci.hako', 'apply_retry', { desired_generation: gen - 1 });
check(stale?.error == 'revision_conflict', 'accepted stale retry');
call('apply_retry', { desired_generation: gen });
st = wait_state('applied', gen);
verify(st, 43);
print('explicit retry applied current target\n');

gen = save({ interval: '44m' }, [], 9090);
wait_state('checking', gen);
gen = control('stop');
st = wait_state('stopped', gen);
check(!st.running && !st.clash_api && !st.network.managed &&
  !bus.call('service', 'list', { name: 'hako-core' })['hako-core'], 'core or runtime status survived stop');
gen = interval(30);
check(status().apply_state == 'stopped' && !status().running, 'save started a stopped core');
if (opened) verify(wait_state('applied', control('start')), 30);
print('stop won over in-flight work, initial NTP interval restored\n');
