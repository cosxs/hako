#!/usr/bin/ucode
// Verify the actual restart rather than procd accepting a reload request.
'use strict';
import { readfile, access } from 'fs';
import { clash_api, clash_request } from 'hako.clash';
const work = ARGV[0], run = '/var/run/hako';
const expected = readfile(work + '/config.json');
const rules = readfile(work + '/next.nft');
const api = clash_api(json(expected));
for (let attempt = 0; attempt < 35; attempt++) {
  sleep(250);
  if (access(run + '/reloading') || expected != readfile(run + '/config.json')) continue;
  if (rules && rules != readfile(run + '/firewall.nft')) continue;
  if (api && clash_request(api, 'GET', '/version')?.status != 200) continue;
  if (system('/etc/init.d/hako running >/dev/null 2>&1') == 0) exit(0);
}
exit(1);
