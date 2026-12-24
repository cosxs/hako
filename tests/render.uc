'use strict';
import * as fs from 'fs';
import { cursor } from 'uci';
import { load_document, seed } from '../server/config/native.uc';
import { render } from '../server/config/render.uc';

const root = ARGV[0];
const db = cursor(root, root + '/.uci') ?? die('UCI cursor failed');
const profile = db.get('hako', 'main', 'profile');
if (type(profile) != 'string') die('missing profile');
const folder = root + '/subscriptions/' + profile;
const sources = {};
for (let file in fs.lsdir(folder) ?? [])
  sources[substr(file, 0, -5)] = load_document(folder + '/' + file);
const templates = ARGV[1];
const doc = load_document(templates ? templates + '/default.json' : root + '/profile.json');
if (templates) seed(db, profile, doc);
const result = render(db, profile, doc, { sources });
printf("%.J\n", result.config);
