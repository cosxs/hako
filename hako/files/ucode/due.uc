#!/usr/bin/ucode
'use strict';
import { cursor } from 'uci';
import { valid_name, subscription_file } from 'hako.profile';

const uci = cursor();
uci.foreach('hako', null, (s) => {
  const remote = s['.type'] == 'profile' && s.type == 'remote';
  if (!remote && !(s['.type'] == 'extension' && s.policy_path && s.enabled != '0')) return;
  const name = remote ? substr(s['.name'], 8) : s.owner;
  const id = remote ? 'profile' : s.id;
  const interval = s.update_interval ?? '24h';
  if (valid_name(name) && subscription_file(name, id) && match(interval, /^([0-9]+[smhd])+$/))
    printf('%s %s %s %s %d\n', remote ? 'refresh' : 'update', name, id, interval, +(s.last_update ?? 0));
});
