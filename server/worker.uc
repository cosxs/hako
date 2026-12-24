#!/usr/bin/ucode
'use strict';

import * as fs from 'fs';
import { load_document } from './config/native.uc';
import { maintenance } from './system/maintenance.uc';
import { run_store } from './store/profile.uc';
import { apply_job, shutdown } from './core/apply.uc';

// All paths come from the manager's fixed startup arguments. The ubus
// payload is read from a private file, never passed on the command line.
const kind = ARGV[0] ?? die('missing task');
if (kind == 'shutdown') {
  shutdown();
  exit(0);
}
const job = ARGV[1] ?? die('missing job directory');
const base = ARGV[2] ?? die('missing configuration directory');
const lease = fs.open(job + '/input') ?? die('missing task input');
if (!lease.lock('s')) die('cannot lock task input');
const request = load_document(job + '/input');
let response;
if (kind in ['prepare', 'activate', 'halt', 'cleanup', 'reconcile', 'network'] && base == '/etc/hako') {
  try { response = apply_job(kind, request, job); }
  catch (e) {
    const code = '' + e;
    response = { error: code in ['service_conflict', 'stop_failed', 'procd_failed', 'procd_unavailable', 'invalid_run', 'policy_cleanup', 'firewall_cleanup'] ? code : 'worker_failed' };
  }
} else if ((kind in ['system', 'install', 'rotate', 'update_check'] && base == '/etc/hako') ||
           (kind == 'system' && request.method in ['upstream_dns','router_options','wireguard_keypair'])) {
  try { response = maintenance(kind, request, job); }
  catch (e) { response = { error: 'system_failed' }; }
} else if (kind in ['snapshot', 'save', 'audit', 'control', 'query', 'fetch', 'verify', 'due', 'publish', 'settle']) {
  const app = fs.dirname(getenv('HAKO_TEMPLATE_DIR')) ?? die('missing template directory');
  response = run_store(kind, base, app, job, request);
} else {
  exit(1);
}
const bytes = sprintf('%J', response);
if (fs.writefile(job + '/output', bytes) !== length(bytes)) exit(1);
