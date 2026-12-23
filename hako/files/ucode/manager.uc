#!/usr/bin/ucode
'use strict';

import * as loop from 'uloop';
import { connect } from 'ubus';
import { readfile, readlink } from 'fs';
import { methods } from './manager/rpc.uc';
import { start_probe } from './manager/tasks.uc';
import { configuration } from './manager/cache.uc';
import { system_tasks } from './manager/system.uc';
import { application } from './manager/apply.uc';
import { network_events } from './manager/events.uc';

// Only the private-bus tests supply a socket and a matching scratch directory.
const socket = ARGV[0] ?? '/var/run/ubus/ubus.sock';
const dir = ARGV[1] ?? '/var/run/hako';
const app = sourcepath(0, true);
const ctx = { socket, dir, live: !length(ARGV), root: ARGV[1] ? dir + '/store' : '/etc/hako', worker: app + '/worker.uc' };
const info = {
  object: 'luci.hako',
  version: trim(readfile(app + '/version') ?? 'development'),
  pid: int(readlink('/proc/self'))
};

const started = clock(true)[0];
let bus, object, cancel, reconnect, config, apply, events, maintenance, stopping = false, retry = 250;
gc('stop');
loop.init();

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
  if (object && !length(bus.list(info.object))) loop.end();
});

function publish() {
  bus = connect(socket, 1);
  if (!bus) {
    reconnect.set(retry);
    retry = min(retry * 2, 5000);
    return;
  }

  const task = { task_id: trim(readfile('/proc/sys/kernel/random/uuid')), kind: 'startup' };
  apply = application(ctx, () => ({ ...config.status(), installing: maintenance.installing() }));
  maintenance = system_tasks(ctx, apply);
  config = configuration(ctx, apply);
  object = bus.publish(info.object, methods(info, started, task, config, apply, maintenance, ctx.live));
  if (!object)
    die('Unable to publish ' + info.object + ': ' + bus.error());

  retry = 250;
  if (ctx.live) events = network_events(bus, apply);
  cancel = start_probe(ctx, task);
}

reconnect = loop.timer(-1, publish);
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
  if (cancel) cancel();
  cancel = null;
  if (bus) bus.disconnect();
  bus = object = null;
  if (!stopping) warn('hako: ubus disconnected, reconnecting\n');
}
loop.done();
