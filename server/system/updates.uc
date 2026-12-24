'use strict';

import * as fs from 'fs';
import * as loop from 'uloop';
import { connect } from 'ubus';
import { run } from '../tasks.uc';
import { uuid } from '../core/process.uc';

// Only metadata is fetched on a schedule. The installer uses the exact
// version and digest reviewed in LuCI, never a client-supplied URL.
const apk = 'luci-app-hako.apk';

/**
 * @param {{enabled: string, interval: string}|null} options
 * @param {number} started
 * @param {number|null} last
 * @param {number} now
 */
export function check_due(options, started, last, now) {
  if (!options || options.enabled == '0') return false;
  // Let networking and the system clock settle on first boot.
  return last == null ? now - started >= 300 : now - last >= int(options.interval ?? '24') * 3600;
};

/**
 * @param {{tag_name: string, draft: boolean, prerelease: boolean, assets: array, body: string}} release
 * @param {string} current
 */
export function candidate(release, current) {
  const tag = release?.tag_name;
  if (release?.draft || release?.prerelease || type(tag) != 'string' ||
      !match(tag, /^v[0-9]+\.[0-9]+\.[0-9]+$/) || type(release.assets) != 'array')
    return { error: 'invalid_release' };
  const version = substr(tag, 1);
  // The release workflow emits one r1 package per stable tag.
  if (!match(current, /^([0-9]+\.[0-9]+\.[0-9]+|0_git[0-9]+)(-r[0-9]+)?$/))
    return { error: 'invalid_version' };
  const proc = fs.popen(`apk version -t '${version}-r1' '${current}'`);
  const order = proc?.read('line');
  if (!proc || proc.close() != 0 || !order) return { error: 'invalid_version' };
  if (trim(order) != '>') return { version, available: false };
  const file = filter(release.assets, a => a.name == apk)[0];
  const digest = type(file?.digest) == 'string' ? '' + file.digest : '';
  if (!file || !length(filter(release.assets, a => a.name == apk + '.sha256')) ||
      !match(digest, /^sha256:[0-9a-f]{64}$/))
    return { error: 'missing_package' };
  return { version, available: true, digest: substr(digest, 7),
    notes: type(release.body) == 'string' ? release.body : '' };
};

/**
 * @param {string} dir
 * @param {{version: string, digest: string, token: string}} release
 */
function launch(dir, release) {
  // Give procd its own instance: apk may stop or replace the manager.
  const bus = connect(null, 2);
  if (!bus) return false;
  const name = 'hako-upgrade';
  const existing = bus.call('service', 'list', { name })?.[name];
  if (bus.error() || (existing && (!existing.instances?.install ||
      existing.instances.install.running || existing.instances.install.command?.[1] != dir + '/upgrade.sh'))) {
    bus.disconnect();
    return false;
  }
  const command = ['/bin/sh', dir + '/upgrade.sh', release.version, release.digest, release.token];
  bus.call('service', 'set', { name, instances: { install: { command, stderr: true } } });
  const ok = !bus.error();
  bus.disconnect();
  return ok;
}

/**
 * @param {{dir: string, app: string, root: string, worker: string, live: boolean, tasks: object}} ctx
 * @param {string} version
 * @param {function} preferences
 * @param {function} busy
 */
export function plugin_updates(ctx, version, preferences, busy) {
  const path = ctx.dir + '/upgrade.json';
  let release, checked, last, cancel, error;
  const started = clock(true)[0];

  function progress() {
    const text = fs.readfile(path);
    if (!text) return null;
    let record;
    try { record = json(text); } catch (e) { return { error: 'upgrade_failed' }; }
    if (record.running && clock(true)[0] - record.start > 600)
      return { error: 'upgrade_timeout' };
    return record;
  }

  function status() {
    const install = progress();
    return { checking: !!cancel, checked_at: checked, error: install?.error || error,
      available: !!release?.available, version: release?.version,
      installing: !!install?.running, target: install?.version };
  }

  function check() {
    if (cancel || progress()?.running) return { error: 'busy' };
    fs.unlink(path);
    last = clock(true)[0];
    error = null;
    release = null;
    cancel = run(ctx, 'update_check', { version }, function(result) {
      cancel = null;
      checked = time();
      error = result.error || null;
      if (!error) release = { ...result, token: uuid() };
    });
    return { checking: true };
  }

  const timer = loop.interval(60000, function() {
    if (check_due(preferences(), started, last, clock(true)[0])) check();
  }) ?? die('timer_failed');

  return {
    status, check,
    details: function() {
      if (!release || !release.available) return { error: 'release_changed' };
      return { version: release.version, notes: release.notes, token: release.token };
    },
    /** @param {string} token */
    upgrade: function(token) {
      if (busy() || cancel || progress()?.running) return { error: 'busy' };
      if (!release || !release.available || token !== release.token) return { error: 'release_changed' };
      const script = fs.readfile(ctx.app + '/upgrade.sh');
      if (!script || fs.writefile(ctx.dir + '/upgrade.sh', script) !== length(script))
        return { error: 'storage_error' };
      const record = { running: true, version: release.version, start: clock(true)[0] };
      const data = sprintf('%J', record);
      if (fs.writefile(path, data) !== length(data) || !launch(ctx.dir, release)) {
        fs.unlink(path);
        return { error: 'upgrade_failed' };
      }
      release = null;
      return { installing: true, target: record.version };
    },
    close: function() {
      timer.cancel();
      if (cancel) cancel();
    }
  };
};
