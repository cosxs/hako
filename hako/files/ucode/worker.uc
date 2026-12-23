#!/usr/bin/ucode
'use strict';

import * as fs from 'fs';
import { connect } from 'ubus';
import { maintenance } from './system/maintenance.uc';
import { run_store } from './store/profile.uc';
import { apply_job, shutdown } from './jobs/apply.uc';

// All paths come from the manager's fixed startup arguments. The ubus
// payload is read from a private file, never passed on the command line.
const kind = ARGV[0], job = ARGV[1], base = ARGV[2];
if (kind == 'shutdown') {
  shutdown();
  exit(0);
}
const request = json(fs.readfile(job + '/input'));
let response;
if (kind == 'probe') {
  const bus = connect(base, 2);
  if (!bus || bus.call('luci.hako', 'status', {})?.task_id !== request.task_id) exit(1);
  response = { task_id: request.task_id };
} else if (kind in ['prepare', 'activate', 'halt', 'reconcile', 'network'] && base == '/etc/hako') {
  try { response = apply_job(kind, request, job); }
  catch (e) {
    const code = '' + e;
    response = { error: code in ['service_conflict', 'stop_failed', 'procd_failed', 'procd_unavailable', 'invalid_run', 'policy_cleanup', 'firewall_cleanup'] ? code : 'worker_failed' };
  }
} else if (kind in ['system', 'install', 'rotate'] && base == '/etc/hako') {
  try { response = maintenance(kind, request, job); }
  catch (e) { response = { error: 'system_failed' }; }
} else if (kind in ['snapshot', 'save', 'audit', 'control', 'query', 'fetch', 'due', 'publish', 'settle']) {
  response = run_store(kind, base, sourcepath(0, true), job, request);
} else {
  exit(1);
}
const bytes = sprintf('%J', response);
if (fs.writefile(job + '/output', bytes) !== length(bytes)) exit(1);
