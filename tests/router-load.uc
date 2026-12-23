#!/usr/bin/ucode
// Disposable guest only. Changes the active profile and cycles the proxy.
'use strict';
import { connect } from 'ubus';
import * as fs from 'fs';

if (ARGV[0] != '--disposable') die('requires --disposable');
const bus = connect(null, 20) ?? die('ubus connection failed');
/**
 * @param {string} method
 * @param {object} [params]
 */
function call(method, params) {
  const reply = bus.call('luci.hako', method, params ?? {});
  if (!reply || reply.error) die(method + ': ' + (reply?.error ?? bus.error()));
  return reply;
}
function ms() { const t = clock(true); return t[0]*1000 + t[1]/1000000; }
/**
 * @param {string} method
 * @param {object} args
 */
function save(method, args) {
  const reply = call(method, { revision: call('profile_list').revision, ...args });
  if (!reply.saved) die(method);
  return reply;
}
/**
 * @param {string} action
 * @param {string} phase
 */
function control(action, phase) {
  call('service_control', { action, desired_generation: call('apply_status').desired_generation });
  for (let i = 0; i < 90; i++) {
    if (call('apply_status').apply_state == phase) return;
    sleep(200);
  }
  die('did not reach ' + phase);
}
const initial = call('apply_status');
if (!initial.running || initial.running_profile != 'default') die('requires a running default profile');
control('stop', 'stopped');
let name;
try {
  name = save('profile_copy', { source: 'default', title: 'Benchmark ' + time() }).name;
  save('profile_use', { profile: name });
  const template = json(call('profile_export', { profile: name }).content);
  for (let size in [100, 500, 1000]) {
    const doc = { ...template, outbounds: [...template.outbounds] };
    for (let i = 0; i < size; i++)
      push(doc.outbounds, { type: 'socks', tag: 'QA-' + i, server: '127.0.0.1', server_port: 65000 });
    const reply = save('config_save', { scope: 'raw', profile: name, content: sprintf('%J',doc) });
    const reads = [];
    let cold;
    for (let i = 0; i <= 100; i++) {
      const start = ms(), r = call('config_read', { scope: 'profile', profile: name });
      const elapsed = ms()-start;
      if (r.revision != reply.revision || length(r.items) < size) die('stale or truncated snapshot');
      if (i) push(reads,elapsed);
      else cold = elapsed;
    }
    sort(reads,(a,b) => a-b);
    const pid = call('status').pid;
    printf('%d nodes: first %.1f ms, warm median %.1f ms, p95 %.1f ms, max %.1f ms, RSS %s KiB\n',
      size, cold, reads[49], reads[94], reads[99], match(fs.readfile('/proc/'+pid+'/status') ?? die('missing process status'), /VmRSS:[ \t]+([0-9]+)/)[1]);
  }
} catch(e) {
  warn('benchmark failed: ' + e + '\n');
  if (name) save('profile_use', { profile: 'default' });
  control('start', 'applied');
  exit(1);
}
save('profile_use',{ profile: 'default' });
save('profile_delete',{ profile: name });
control('start', 'applied');
