'use strict';

import { candidate, check_due } from '../server/system/updates.uc';

if (check_due({}, 100, null, 399) || !check_due({}, 100, null, 400))
  die('the first automatic check must wait five minutes');
if (check_due({}, 0, 300, 86699) || !check_due({}, 0, 300, 86700))
  die('default interval is not 24 hours');
if (check_due({ enabled: '0' }, 0, null, 90000) || check_due(null, 0, null, 90000) ||
    !check_due({ interval: '2' }, 0, 60, 7260))
  die('update preferences ignored');

const name = 'luci-app-hako.apk';
const digest = 'sha256:' + sprintf('%064d', 1);
const release = { tag_name: 'v0.1.10', body: 'Release notes', assets: [{ name, digest }, { name: name + '.sha256' }] };
const previous = '0.1.9-r18';
const newer = candidate(release, previous);
if (!newer.available || newer.version != '0.1.10' || newer.notes != release.body ||
    newer.digest != substr(digest, 7)) die('wrong release candidate');
if (candidate(release, '0.1.10-r1').available || candidate(release, '0.2.0-r1').available)
  die('offered reinstall or downgrade');
for (let tag in ['v0.1.11-beta.1', 'trunk', 'v0.2.0/other'])
  if (!candidate({ ...release, tag_name: tag }, previous).error) die('invalid release tag accepted');
for (let patch in [{ draft: true }, { prerelease: true }, { assets: [] }, { assets: [{ name, digest }] },
  { assets: [{ name, digest: 'bad' }, { name: name + '.sha256' }] }])
  if (!candidate({ ...release, ...patch }, previous).error) die('unusable release accepted');
print('plugin updates: timer, stable tags, package and checksum metadata passed\n');
