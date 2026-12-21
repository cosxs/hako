#!/usr/bin/ucode
// Prints what the shell scripts need from the config sing-box runs, through
// the functions of common.sh named the same.
//
// usage: inspect.uc <running config> uses_tun_route|firewall_listeners|tun_route_params|tun_exclude_uids

'use strict';

import { readfile } from 'fs';
import { dns_inbound, tun_route, tun_route_params } from 'hako.config';

let config = null;
try {
  config = json(readfile(ARGV[0]) ?? '');
}
catch (e) {}

switch (ARGV[1]) {
case 'uses_tun_route':
  exit(tun_route(config) ? 0 : 1);

case 'firewall_listeners':
  const dns = dns_inbound(config);
  if (dns?.port > 0) print(`tcp:${dns.port} udp:${dns.port}\n`);
  break;

case 'tun_route_params':
  print(join(' ', tun_route_params(config)), '\n');
  break;

case 'tun_exclude_uids':
  for (let uid in uniq(tun_route(config)?.exclude_uid ?? []))
    if (type(uid) == 'int' && uid >= 0 && uid < 4294967295)
      print(uid, '\n');
  break;

default:
  warn(`hako: unknown inspection '${ARGV[1]}'\n`);
  exit(2);
}

exit(0);
