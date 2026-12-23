// Recreate both ubus-facing objects during a mock installation.
'use strict';
import * as fs from 'fs';
import * as loop from 'uloop';
import { registry } from '../server/tasks.uc';
import { system_tasks } from '../server/system/jobs.uc';

const dir = ARGV[0] ?? die('missing test directory');
const ctx = { live: true, dir, app: dir, root: dir, worker: dir + '/mock.uc' };
const installation = {};
let reloads = 0;
const apply = { running: () => null, status: () => ({}), reload: () => { reloads++; } };
loop.init();
ctx.tasks = registry(dir);
const held = fs.open(dir + '/job.123456/input') ?? die('missing fixture');
if (!held.lock('s')) die('cannot lock fixture');
ctx.tasks.reap();
if (!fs.stat(dir + '/job.123456/input') || fs.stat(dir + '/job.654321'))
  die('orphan cleanup failed');
held.close();

let jobs = system_tasks(ctx, apply, installation);
let reply;
const req = {
  args: {},
  /** @param {object} result */
  reply: function(result) { reply = result; }
};
jobs.install();
const id = installation.task?.task_id;
if (!id) die('no install task');
jobs.close();
ctx.tasks.close();
ctx.tasks = registry(dir, installation.task);
ctx.tasks.reap();
if (fs.stat(dir + '/job.123456')) die('abandoned lease not reclaimed');
jobs = system_tasks(ctx, apply, installation);
jobs.install(req);
if (reply?.error != 'busy' || ctx.tasks.status(id)?.state != 'running') die('duplicate install');
const timeout = loop.timer(5000, () => loop.end()) ?? die('timer failed');
const poll = loop.interval(50, () => { if (!jobs.installing()) loop.end(); }) ?? die('timer failed');
loop.run();
if (ctx.tasks.status(id)?.state != 'succeeded' || reloads != 1) die('lost install on reconnect');
timeout.cancel();
poll.cancel();
jobs.close();
ctx.tasks.close();
loop.done();
print('jobs: orphan cleanup, live leases, install across reconnect and single reload passed\n');
