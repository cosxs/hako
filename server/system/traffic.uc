'use strict';

import * as loop from 'uloop';
import * as http from 'uclient';
import { clash_api } from '../core/clash.uc';
import { checked_plan, owns_listener } from '../core/process.uc';

// /traffic emits one JSON line per second, already in bytes per second.
// HTTP reads may split a record or return several records at once.
export function traffic_window() {
  const up = [], down = [];
  let pending = '';

  /** @param {string} chunk */
  function feed(chunk) {
    const lines = split(pending + chunk, '\n');
    pending = pop(lines);
    if (length(pending) > 512) return false;
    for (let line in lines) {
      let sample;
      try { sample = json(line); } catch (e) { return false; }
      if (type(sample?.up) != 'int' || type(sample?.down) != 'int' || sample.up < 0 || sample.down < 0)
        return false;
      push(up, sample.up);
      push(down, sample.down);
      if (length(up) > 60) {
        shift(up);
        shift(down);
      }
    }
    return true;
  }
  return { feed, snapshot: () => ({ up, down }) };
};

// Keep one asynchronous stream per running core, independent of LuCI clients.
// Only look up the verified controller when opening a connection.
/** @param {function} running */
export function traffic_monitor(running) {
  let client, window, pid, failed, last;

  function close() {
    if (client) client.free();
    client = window = pid = null;
  }

  // Release uclient from the timer, never from inside its own callback.
  function fail() { failed = true; }

  /** @param {{pid: integer, id: string}} active */
  function connect(active) {
    const api = clash_api(checked_plan(active.id));
    if (!api || !owns_listener(active.pid, api.port)) return;
    const host = api.host in [ '', '0.0.0.0', '[::]' ] ? '127.0.0.1' : api.host;
    const headers = api.secret ? { Authorization: 'Bearer ' + api.secret } : {};
    pid = active.pid;
    failed = false;
    last = clock(true)[0];
    window = traffic_window();
    client = http.new(`http://${host}:${api.port}/traffic`, null, {
      header_done: function() {
        if (this.status().status != 200) fail();
      },
      data_read: function() {
        let chunk;
        while (!failed && (chunk = this.read(4096))) {
          if (!window.feed(chunk)) return fail();
          last = clock(true)[0];
        }
      },
      data_eof: fail,
      error: fail
    });
    if (!client || !client.set_timeout(4000) || !client.connect() || !client.request('GET', { headers }))
      fail();
  }

  const watch = loop.interval(1000, function() {
    const active = running();
    if (client && !failed && active?.pid === pid && clock(true)[0] - last < 4) return;
    close();
    if (active?.pid && active.id) {
      try { connect(active); } catch (e) { close(); }
    }
  }) ?? die('timer_failed');

  return {
    snapshot: () => window && !failed && running()?.pid === pid ? window.snapshot() : { up: [], down: [] },
    close: function() { watch.cancel(); close(); }
  };
};
