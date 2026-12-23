'use strict';
import * as fs from 'fs';
import { cursor } from 'uci';
import { render } from '../server/config/render.uc';

const root = ARGV[0];
const db = cursor(root, root + '/.uci');
const profile = db.get('hako', 'main', 'profile');
const folder = root + '/subscriptions/' + profile;
const sources = {};
for (let file in fs.lsdir(folder) ?? [])
  sources[substr(file, 0, -5)] = json(fs.readfile(folder + '/' + file));
const result = render(db, profile, json(fs.readfile(root + '/profile.json')),
  json(fs.readfile(root + '/sing-box.json')), { sources });
printf("%.J\n", result.config);
