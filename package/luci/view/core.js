'use strict';
'require view';
'require form';
'require hako.client as client';
'require hako.config as config';
'require hako.form as fields';
'require hako.http-clients as http';
'require hako.tabs as tabs';
'require hako.ui as controls';

function logging(profile) {
  const item = profile.items.find(s => s.kind === 'log');
  const log = item?.value || { disabled: false, level: 'warn', timestamp: true };
  const map = controls.profileMap(profile, { log: {} });
  const section = map.section(form.NamedSection, 'log', 'log', '日志');
  const { add, read } = fields.bind(map, section, log);
  add(null, 'disabled', form.Flag);
  const levels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'panic'];
  add(null, 'level', form.ListValue, { choices: fields.choices(levels), fallback: 'warn', empty: false }).rmempty = false;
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

return view.extend({
  load() { return config.read(); },
  render(profile) {
    return tabs.render(profile, [
      ['log', '日志', logging],
      ['ntp', 'NTP', ntp],
      ['http', 'HTTP 客户端', http.panel]
    ]);
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
