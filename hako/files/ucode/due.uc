#!/usr/bin/ucode
'use strict';
import { cursor } from 'uci';
import { stat } from 'fs';
import { subscription_enabled, subscription_file } from 'hako.profile';

const uci = cursor(getenv('HAKO_CONFDIR'), getenv('HAKO_SAVEDIR'));
const now = time();
const run = ARGV[0] ?? '/var/run/hako';
const units = { s: 1, m: 60, h: 3600, d: 86400 };

function seconds(rest) {
  let total = 0;
  while (length(rest)) {
    const part = match(rest, /^([0-9]+)([smhd])/);
    if (!part) return 0;
    total += +part[1] * units[part[2]];
    rest = substr(rest, length(part[0]));
  }
  return total;
}

uci.foreach('hako', null, (s) => {
  const remote = s['.type'] == 'profile' && s.type == 'remote';
  if (!remote && !(s['.type'] == 'extension' && subscription_enabled(s) && s.enabled != '0')) return;
  const name = remote ? substr(s['.name'], 8) : s.owner;
  const id = remote ? 'profile' : s.id;
  const interval = seconds(s.update_interval ?? '24h');
  const last = +(s.last_update ?? 0);
  if (!interval || now < last + interval || !subscription_file(name, id)) return;

  // An offline provider must not hold the edit lock every minute. The
  // retry marker is volatile, and manual checks ignore it entirely.
  const action = remote ? 'refresh' : 'update';
  const failed = stat(run + '/failed.' + action + '.' + name + '.' + id)?.mtime;
  if (failed > last && now >= failed && now < failed + min(interval, 3600)) return;
  printf('%s %s %s\n', action, name, id);
});
