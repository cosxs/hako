#!/usr/bin/ucode
'use strict';

import * as loop from 'uloop';
import { connect } from 'ubus';
import { readfile, readlink } from 'fs';
import { methods } from './rpc.uc';
import { registry, run } from './tasks.uc';
import { configuration } from './config/cache.uc';
import { system_tasks } from './system/jobs.uc';
import { plugin_updates } from './system/updates.uc';
import { application } from './core/scheduler.uc';
import { network_events } from './network/events.uc';

// Only the private-bus tests supply a socket and a matching scratch directory.
const socket = ARGV[0] ?? '/var/run/ubus/ubus.sock';
const dir = ARGV[1] ?? '/var/run/hako';
const app = sourcepath(0, true);
const ctx = { socket, dir, live: !length(ARGV), root: ARGV[1] ? dir + '/store' : '/etc/hako', app, worker: length(ARGV) ? app + '/worker.uc' : dir + '/worker.ucb' };
const info = {
  object: 'luci.hako',
  version: trim(readfile(app + '/version') ?? 'development'),
  pid: int(readlink('/proc/self'))
};

const started = clock(true)[0];
// An installation belongs to the process, not to a ubus connection.
const installation = {};
let bus, object, reconnect, config, apply, events, maintenance, stopping = false, retry = 250;
gc('stop');
loop.init();
const updates = ctx.live ? plugin_updates(ctx, info.version,
  () => config?.update_settings(),
  () => maintenance?.installing() || apply?.status()?.active_generation || config?.gate()?.saving) : null;

function stop() {
  stopping = true;
  loop.end();
}

const term = loop.signal('SIGTERM', stop);
const interrupt = loop.signal('SIGINT', stop);
const collect = loop.interval(5000, () => gc('collect'));
// A disconnected socket can leave uloop alive without a published object.
// Check the exact path, independently of status calls from the browser.
const watch = loop.interval(2000, function() {
  if (object && bus && !length(bus.list(info.object) ?? [])) loop.end();
});

function publish() {
  bus = connect(socket, 1);
  if (!bus) {
    reconnect?.set(retry);
    retry = min(retry * 2, 5000);
    return;
  }

  ctx.tasks = registry(dir, installation.task);
  if (ctx.live) ctx.log = '/var/log/hako/app.log';
  apply = application(ctx, () => ({ ...config?.gate(), installing: maintenance?.installing() }), run);
  maintenance = system_tasks(ctx, apply, installation);
  // procd starts a fresh manager on first install, upgrade and boot.
  if (ctx.live && !installation.task) maintenance.install();
  config = configuration(ctx, apply);
  object = bus.publish(info.object, methods(info, started, ctx.tasks, config, apply, maintenance, ctx.live, updates));
  if (!object)
    die('Unable to publish ' + info.object + ': ' + bus.error());

  ctx.tasks.reap();
  retry = 250;
  if (ctx.live) events = network_events(bus, apply);
}

reconnect = loop.timer(-1, publish);
if (!term || !interrupt || !collect || !watch || !reconnect) die('timer_failed');
while (!stopping) {
  reconnect.set(retry);
  loop.run();
  if (maintenance) maintenance.close();
  maintenance = null;
  if (events) events();
  events = null;
  if (apply) apply.close();
  apply = null;
  if (config) config.close();
  config = null;
  if (ctx.tasks) ctx.tasks.close();
  if (bus) bus.disconnect();
  bus = object = null;
  if (!stopping) warn('hako: ubus disconnected, reconnecting\n');
}
if (installation.cancel) installation.cancel();
updates?.close();
loop.done();
