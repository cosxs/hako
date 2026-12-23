#!/usr/bin/ucode
// Requires a disposable guest with the default profile running.
'use strict';
import * as fs from 'fs';
import { connect } from 'ubus';
if (ARGV[0] != '--disposable') die('requires --disposable');
const bus = connect(null, 15) ?? die('ubus connection failed');
/**
 * @param {string} method
 * @param {object} [params]
 */
function call(method, params) {
  const r = bus.call('luci.hako', method, params ?? {});
  if (!r || (r.error && !(method in ['apply_status','status']))) die(method + ' failed: ' + r?.error);
  return r;
}
/** @param {string} phase */
function wait(phase) {
  for (let i=0; i<130; i++) {
    const state = call('apply_status');
    if (state.apply_state == phase) return state;
    sleep(150);
  }
  die('timeout ' + phase);
}
/**
 * @param {string} method
 * @param {object} args
 */
function edit(method, args) {
  const result = call(method, { ...args, revision: call('profile_list').revision });
  if (!result.saved) die(method);
  return result;
}
const before = wait('applied');
if (before.running_profile != 'default') die('requires active default');
const content = call('profile_export', {profile:'default'}).content;
let doc;
try { doc = json(content); } catch (e) { die('invalid exported profile'); }
doc.ntp.inet4_bind_address = 'invalid';
const bad = edit('profile_import', {title:'Broken candidate',content:sprintf('%J',doc)}).name;
edit('profile_use',{profile:bad});
const failed = wait('failed');
const info = call('status');
if (failed.core_pid !== before.core_pid || info.profile !== 'default' ||
    info.profile_title == 'Broken candidate' || info.running_profile !== info.profile)
  die('displayed the rejected profile');
edit('profile_use',{profile:'default'});
const active = wait('applied');
edit('profile_delete',{profile:bad});
print('control: failed switch retained original profile and title\n');

const path = '/etc/hako/profiles/default.json';
const original = fs.readfile(path);
if (!original) die('no default');
try {
  if (fs.writefile(path,'{') != 1) die('fault injection failed');
  const r = bus.call('luci.hako','config_reload',{scope:'profile'});
  if (r?.error != 'document_invalid') die('expected document_invalid');
  call('service_control',{action:'stop',desired_generation:active.desired_generation});
  const stopped = wait('stopped');
  if (stopped.running || stopped.enabled || fs.stat('/var/run/hako/network.json') ||
      fs.readfile(path) != '{') die('unsafe stop');
} catch (e) {
  fs.writefile(path,original);
  die('' + e);
}
if (fs.writefile(path,original) != length(original)) die('failed to restore profile');
const restored = call('config_reload',{scope:'profile'});
call('service_control',{action:'start',desired_generation:restored.desired_generation});
wait('applied');
print('control: stop with invalid profile, cleanup and restart passed\n');
