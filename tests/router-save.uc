#!/usr/bin/ucode
// Only for a disposable guest with a fresh template and the proxy disabled.
'use strict';
import { connect } from 'ubus';

if (ARGV[0] != '--disposable') die('requires --disposable');
const bus = connect(null, 15);
function call(method, params) {
  const reply = bus.call('luci.hako', method, params ?? {});
  if (!reply || reply.error) die(method + ': ' + (reply?.error ?? bus.error()));
  return reply;
}
function read() {
  return call('config_read', { scope: 'profile' });
}
function millis() {
  const t = clock(true);
  return t[0] * 1000 + t[1] / 1000000;
}
function stats(label, samples) {
  sort(samples, (a, b) => a - b);
  printf('%s n=100 median=%.1f p95=%.1f max=%.1f ms\n', label, samples[49], samples[94], samples[99]);
}
function interval(view) {
  return filter(view.items, row => row.kind == 'ntp')[0].value.interval;
}

const current = read();
if (call('apply_status').enabled || current.name != 'default' ||
    current.settings.logs.retention_days !== '7' || interval(current) !== '30m')
  die('requires default profile, 7 days of log retention, 30m NTP and proxy disabled');

let revision = current.revision;
for (let scope in ['settings', 'profile']) {
  const writes = [], reads = [];
  for (let i = 0; i < 100; i++) {
    const days = i % 2 ? '7' : '8';
    const minutes = i % 2 ? '30m' : '31m';
    const changes = scope == 'settings'
      ? { changes: { logs: { retention_days: days } } }
      : { ops: [{ kind: 'ntp', action: 'set', id: 'ntp', value: { interval: minutes } }] };
    const start = millis();
    const result = call('config_save', { revision, scope, ...changes });
    const saved = millis();
    const view = read();
    push(writes, saved - start);
    push(reads, millis() - saved);
    if (!result.saved || result.revision === revision || view.revision !== result.revision ||
        view.desired_generation !== result.desired_generation) die('revision mismatch');
    if (scope == 'settings' ? view.settings.logs.retention_days !== days : interval(view) !== minutes)
      die('stale view after save');
    revision = result.revision;
  }
  stats(scope + ' save', writes);
  stats(scope + ' next read', reads);
}
