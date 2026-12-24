'use strict';
'require view';
'require hako.api as rpc';
'require hako.config as config';
'require hako.dns as dns';
'require hako.tabs as tabs';

return view.extend({
  load() {
    return Promise.all([config.read(), L.resolveDefault(rpc.call('upstream_dns'), {})]);
  },
  render([profile, upstream]) {
    return tabs.render(profile, dns.tabs(upstream.addresses || []));
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
