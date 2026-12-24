'use strict';
import * as loop from 'uloop';
import * as http from 'uclient';
import * as fs from 'fs';
import { core_version } from '../core/process.uc';

function default_agent() {
  const version = core_version();
  return version ? 'sing-box/' + version : 'sing-box';
}

// A single bounded request in a disposable worker. Neither the URL nor the
// User-Agent goes through an executable argument, shell, or diagnostic log.
/**
 * @param {string} url
 * @param {string|null} agent
 * @param {string} file
 */
export function download(url, agent, file) {
  const userAgent = agent || default_agent();
  const limit = 1048576;
  const out = fs.open(file, 'w', 0600);
  if (!out) die('storage_error');
  let size = 0, redirected = 0, accepted = false, done = false, failed = false;
  loop.init();
  function fail() {
    failed = true;
    loop.end();
  }
  const client = http.new(url, null, {
    header_done: function() {
      const status = this.status();
      if (status.redirect) {
        if (++redirected > 5 || !this.get_headers().location) return fail();
        this.redirect();
        return;
      }
      if (status.status != 200 || +this.get_headers()['content-length'] > limit) return fail();
      accepted = true;
    },
    data_read: function() {
      if (!accepted || failed) return;
      let bytes;
      while ((bytes = this.read(16384)) != null) {
        size += length(bytes);
        if (size > limit || out.write(bytes) !== length(bytes)) return fail();
      }
    },
    data_eof: function() {
      done = accepted && size > 0 && this.status().data_eof;
      loop.end();
    },
    error: fail
  });
  const deadline = loop.timer(23000, fail) ?? die('timer_failed');
  if (client && client.ssl_init({ ca_files: ['/etc/ssl/certs/ca-certificates.crt'], verify: true }) &&
      client.set_timeout(20000) && client.connect() &&
      client.request('GET', { headers: { 'User-Agent': userAgent } }))
    loop.run();
  deadline.cancel();
  if (client) client.free();
  loop.done();
  if (!out.close() || !done || failed) die('download_failed');
};
