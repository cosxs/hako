'use strict';
'require view';
'require hako.ui as controls';
'require form';
'require hako.form as fields';
'require hako.client as client';
'require hako.config as config';

return view.extend({
  load() { return config.read(); },

  render(profile) {
    const row = profile.items.find(s => s.kind === 'ntp');
    const old = row?.value || { enabled: false, server: 'time.apple.com', server_port: 123, interval: '30m' };
    const map = controls.profileMap(profile, 'Hako · 内核设置', { ntp: {} });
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

    this.handleSave = () => fields.submit(map, profile, () => {
      const next = binding.read(old);
      detour(next);
      if (binding.get('enabled') === '1' && !binding.get('server').trim()) throw new Error('请填写 NTP 服务器地址');
      if (next.enabled && !next.server) next.server = binding.get('server').trim();
      return config.edit('ntp', row, next);
    });
    return map.render();
  },

  handleSaveApply: null,
  handleReset() { window.location.reload(); }
});
