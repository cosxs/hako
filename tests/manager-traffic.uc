// Test framing and retention without opening a socket or waiting a minute.
'use strict';
import { traffic_window } from '../server/system/traffic.uc';

const window = traffic_window();
if (!window.feed('{"up":25,"do') || length(window.snapshot().up)) die('published an incomplete record');
if (!window.feed('wn":14}\r\n{"up":0,"down":0}\n{"up":1') || !window.feed(',"down":2}\n'))
  die('could not parse traffic stream');
const first = window.snapshot();
if (join(',', first.up) != '25,0,1' || join(',', first.down) != '14,0,2') die('wrong rates');

for (let i = 2; i <= 125; i++)
  if (!window.feed(sprintf('%J\n', { up: i, down: 2 * i }))) die('sample rejected');
const last = window.snapshot();
if (length(last.up) != 60 || length(last.down) != 60 ||
    last.up[0] != 66 || last.down[0] != 132 || last.up[59] != 125 || last.down[59] != 250)
  die('wrong traffic window');

for (let part in ['invalid\n', 'null\n', '{"up":-1,"down":2}\n', '{"down":3}\n', sprintf('%0600d', 1)])
  if (traffic_window().feed(part)) die('invalid traffic input accepted');
print('traffic: framing, zero rates, 60 samples and invalid input passed\n');
