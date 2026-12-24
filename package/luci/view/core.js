'use strict';
'require view';
'require form';
'require ui';
'require validation';
'require hako.api as rpc';
'require hako.client as client';
'require hako.config as config';
'require hako.dns as dns';
'require hako.form as fields';
'require hako.http-clients as http';
'require hako.network as net';
'require hako.tabs as tabs';
'require hako.ui as controls';

function logging(profile) {
  const item = profile.items.find(s => s.kind === 'log');
  const log = item?.value || { disabled: false, level: 'warn', timestamp: true };
  const map = new form.JSONMap({ log: {} });
  const section = map.section(form.NamedSection, 'log', 'log', '日志');
  const { add, read } = fields.bind(map, section, log);
  add(null, 'disabled', form.Flag);
  const levels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'panic'];
  add(null, 'level', form.ListValue, { choices: fields.choices(levels), fallback: 'warn' }).rmempty = false;
  add(null, 'timestamp', form.Flag, { fallback: true });
  const save = () => fields.submit(map, profile, () => config.edit('log', item, read(log)));
  return { map, save };
}

function ntp(profile) {
  const row = profile.items.find(s => s.kind === 'ntp');
  const old = row?.value || { enabled: false, server: 'time.apple.com', server_port: 123, interval: '30m' };
  const map = controls.profileMap(profile, { ntp: {} });
  const section = map.section(form.NamedSection, 'ntp', 'ntp', 'NTP');
  section.tab('basic', '基础');
  section.tab('dial', '拨号字段');
  const binding = fields.bind(map, section, old);
  const { add, timing } = binding;
  add('basic', 'enabled', form.Flag);
  add('basic', 'server', form.Value, { fallback: 'time.apple.com' });
  binding.number('basic', 'server_port', { fallback: '123', min: 1, max: 65535 });
  timing('basic', 'interval', 'm', { fallback: '30' });
  const detour = client.dialFields(binding, profile, row);

  const save = () => fields.submit(map, profile, () => {
    const next = binding.read(old);
    detour(next);
    if (binding.get('enabled') === '1' && !binding.get('server').trim()) throw new Error('请填写 NTP 服务器地址');
    if (next.enabled && !next.server) next.server = binding.get('server').trim();
    return config.edit('ntp', row, next);
  });
  return { map, save };
}

function service(profile) {
  const item = profile.items.find(s => s.kind === 'service' && s.value.type === 'api');
  const old = item?.value || { type: 'api' };
  const map = new form.JSONMap({ api: {} });
  const section = map.section(form.NamedSection, 'api', 'api', 'sing-box API');
  section.tab('basic', '基础');
  section.tab('listen', '监听字段');
  section.tab('dashboard', '面板');
  const binding = fields.bind(map, section, old);
  const { add, get, read, timing } = binding;
  add('basic', 'listen');
  binding.number('basic', 'listen_port', { min: 1, max: 65535 });
  add('basic', 'secret').password = true;
  add('basic', 'access_control_allow_origin', form.DynamicList);
  add('basic', 'access_control_allow_private_network', form.Flag);

  net.listener(binding);

  const clients = profile.items.filter(s => s.kind === 'http_client').map(s => s.value.tag);
  add('dashboard', 'dashboard.enabled', form.Flag, { fallback: false, title: 'enabled' });
  add('dashboard', 'dashboard.path', form.Value, { title: 'path' });
  add('dashboard', 'dashboard.download_url', form.Value, { title: 'download_url' });
  add('dashboard', 'dashboard.http_client', form.ListValue, { choices: { '': '默认', ...fields.choices(clients) }, title: 'http_client' });
  timing('dashboard', 'dashboard.update_interval', 'h', { title: 'update_interval' });

  const save = () => {
    if (!get('listen').trim() && !get('listen_port').trim()) {
      if (!item) return ui.addNotification(null, E('p', {}, '监听地址和端口均为空，未创建 sing-box API 服务。'), 'info');
      return controls.show('删除 sing-box API 服务', E('p', {}, '监听地址和端口均为空。删除后，所有配置文件将失去此服务的密钥、监听字段和面板配置。'),
        () => config.save(profile, { kind: 'service', id: item.id, action: 'delete' }), '删除');
    }
    return fields.submit(map, profile, () => {
      const next = read(old);
      if (!next.listen || !net.ip(next.listen))
        throw new Error('请填写 IPv4 或 IPv6 监听地址');
      if (!next.listen_port) throw new Error('请填写监听端口');
      if (next.dashboard?.download_url && !/^https?:\/\/[^/\s?#]+\S*$/.test(next.dashboard.download_url))
        throw new Error('面板下载地址需要使用 HTTP 或 HTTPS');
      if (next.dashboard?.path && !next.dashboard.path.startsWith('/')) throw new Error('面板路径需要使用绝对路径');
      if (next.dashboard && !Object.keys(next.dashboard).length) delete next.dashboard;
      return config.edit('service', item, next);
    });
  };
  return { map, save };
}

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

function experimental(profile) {
  const map = new form.JSONMap({ clash_api: {}, cache_file: {} });
  const clash = profile.items.find(s => s.kind === 'clash_api');
  const cache = profile.items.find(s => s.kind === 'cache_file');
  const api = clash?.value || { external_controller: '127.0.0.1:9090' };
  const file = cache?.value || { enabled: false };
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

  const c = fields.bind(map, map.section(form.NamedSection, 'cache_file', 'cache_file', '缓存文件'), file);
  c.add(null, 'enabled', form.Flag);
  c.add(null, 'path').placeholder = 'cache.db';
  c.add(null, 'cache_id');
  c.add(null, 'store_fakeip', form.Flag);
  c.add(null, 'store_dns', form.Flag);
  c.add(null, 'buffer_size', form.Value, { parse: fields.size });
  c.add(null, 'flush_interval', form.Value, { parse: fields.time });

  const save = () => fields.submit(map, profile, () => {
    const nextApi = a.read(api);
    detour(nextApi);
    const nextFile = c.read(file);
    return [
      !fields.same(api, nextApi) && config.edit('clash_api', clash, nextApi),
      !fields.same(file, nextFile) && config.edit('cache_file', cache, nextFile)
    ];
  });
  return { map, save };
}

return view.extend({
  load() {
    return Promise.all([config.read(), L.resolveDefault(rpc.call('upstream_dns'), {})]);
  },
  render([profile, upstream]) {
    return tabs.render(profile, [
      ['log', '日志', logging],
      ['dns', 'DNS', p => dns.panel(p, upstream.addresses || [])],
      ['ntp', 'NTP', ntp],
      ['http', 'HTTP 客户端', http.panel],
      ['api', 'sing-box API', service],
      ['experimental', '实验性', experimental]
    ]);
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
