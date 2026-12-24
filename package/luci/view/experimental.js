'use strict';
'require view';
'require form';
'require validation';
'require hako.client as client';
'require hako.config as config';
'require hako.form as fields';
'require hako.tabs as tabs';
'require hako.ui as controls';

function controller(sid, value) {
  const match = /^(.+):(\d{1,5})$/.exec(value.trim());
  if (!match || +match[2] < 1 || +match[2] > 65535) return '请填写地址和端口，如 127.0.0.1:9090';
  const host = match[1];
  if (host.startsWith('[') && host.endsWith(']'))
    return !!validation.parseIPv6(host.slice(1, -1)) || '请填写有效的 IPv6 地址';
  if (/^[\d.]+$/.test(host)) return validation.parseIPv4(host)?.join('.') === host || '请填写有效的 IPv4 地址';
  const name = host.replace(/\.$/, '');
  return name.length <= 253 && name.split('.').every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s)) ||
    '请填写有效的主机名，IPv6 地址须加方括号';
}

function clashApi(profile) {
  const map = controls.profileMap(profile, { clash_api: {} });
  const clash = profile.items.find(s => s.kind === 'clash_api');
  const api = clash?.value || { external_controller: '127.0.0.1:9090' };
  const a = fields.bind(map, map.section(form.NamedSection, 'clash_api', 'clash_api', 'Clash API'), api);
  const address = a.add(null, 'external_controller');
  address.rmempty = false;
  address.validate = controller;
  a.add(null, 'external_ui');
  a.add(null, 'external_ui_download_url').validate = (_, v) =>
    !v || /^https?:\/\/[^/\s?#]+\S*$/.test(v.trim()) || '请输入 HTTP 或 HTTPS 地址';
  const detour = client.outbound(a, profile, api, null, 'external_ui_download_detour');
  a.add(null, 'secret').password = true;
  a.add(null, 'access_control_allow_origin', form.DynamicList);
  a.add(null, 'access_control_allow_private_network', form.Flag);

  const save = () => fields.submit(map, profile, () => {
    const next = a.read(api);
    detour(next);
    return !fields.same(api, next) && config.edit('clash_api', clash, next);
  });
  return { map, save };
}

function cacheFile(profile) {
  const map = controls.profileMap(profile, { cache_file: {} });
  const cache = profile.items.find(s => s.kind === 'cache_file');
  const file = cache?.value || { enabled: false };
  const c = fields.bind(map, map.section(form.NamedSection, 'cache_file', 'cache_file', '缓存文件'), file);
  c.add(null, 'enabled', form.Flag);
  c.add(null, 'path').placeholder = 'cache.db';
  c.add(null, 'cache_id');
  c.add(null, 'store_fakeip', form.Flag);
  c.add(null, 'store_dns', form.Flag);
  c.add(null, 'buffer_size', form.Value, { parse: fields.size });
  c.add(null, 'flush_interval', form.Value, { parse: fields.time });

  const save = () => fields.submit(map, profile, () => {
    const next = c.read(file);
    return !fields.same(file, next) && config.edit('cache_file', cache, next);
  });
  return { map, save };
}

return view.extend({
  load() { return config.read(); },
  render(profile) {
    return tabs.render(profile, [
      ['clash_api', 'Clash API', clashApi],
      ['cache_file', '缓存文件', cacheFile]
    ]);
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
