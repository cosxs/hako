'use strict';
'require view';
'require form';
'require hako.profile as profiles';
'require hako.fields as fields';
'require hako.client as client';

return view.extend({
  load() { return profiles.read(); },

  render(profile) {
    const row = profile.items.find(s => s.kind === 'ntp');
    const old = row?.value || { enabled: false, server: 'time.apple.com', server_port: 123, interval: '30m' };
    const map = new form.JSONMap({ ntp: {} }, 'Hako · 内核设置');
    const section = map.section(form.NamedSection, 'ntp', 'ntp', 'NTP');
    section.tab('basic', '基础');
    section.tab('dial', '拨号字段');
    const binding = fields.bind(map, section, old);
    const { add, timing } = binding;
    add('basic', 'enabled', form.Flag);
    add('basic', 'server', form.Value, null, null, 'time.apple.com');
    add('basic', 'server_port', form.Value, null, null, '123').datatype = 'range(1,65535)';
    timing('basic', 'interval', 'm', '30');
    const detour = client.dialFields(binding, profile, row);

    this.handleSave = () => fields.submit(map, profile, () => {
      const next = binding.read(old);
      detour(next);
      if (binding.get('enabled') === '1' && !binding.get('server').trim()) throw new Error('请填写 NTP 服务器地址');
      if (next.enabled && !next.server) next.server = binding.get('server').trim();
      return profiles.edit('ntp', row, next);
    });
    return map.render();
  },

  handleSaveApply: null,
  handleReset() { window.location.reload(); }
});
