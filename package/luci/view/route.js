'use strict';
'require view';
'require hako.ui as controls';
'require form';
'require hako.form as fields';
'require hako.client as client';
'require hako.route as route';
'require hako.config as config';

return view.extend({
  load() { return config.read(); },
  render(profile) {
    const row = profile.items.find(s => s.kind === 'route');
    const source = row?.value || {};
    const map = controls.profileMap(profile, 'Hako · 路由设置', { route: {} });
    const section = map.section(form.NamedSection, 'route', 'route', '路由');
    section.tab('basic', '基础');
    section.tab('advanced', '高级配置');
    const b = fields.bind(map, section, source);
    const available = route.destinations(profile);
    const finish = client.outbound(b, profile, source, 'basic', 'final', {}, available);
    const clients = route.httpClients(profile, false);
    b.add('basic', 'default_http_client', form.ListValue, { choices: clients, empty: false, fallback: Object.keys(clients)[0] });
    b.add('basic', 'default_domain_resolver', form.ListValue, { choices: route.servers(profile), member: 'server' });
    client.resolverFields((...args) => b.add('basic', ...args), 'default_domain_resolver');
    b.add('advanced', 'auto_detect_interface', form.Flag);
    b.add('advanced', 'default_interface');
    b.add('advanced', 'default_mark', form.Value, { parse: fields.mark });
    b.add('advanced', 'find_process', form.Flag);
    b.add('advanced', 'find_neighbor', form.Flag);
    b.add('advanced', 'dhcp_lease_files', form.DynamicList);
    this.handleSave = () => fields.submit(map, profile, () => {
      const next = b.read(source);
      finish(next);
      if (fields.list(next.dhcp_lease_files).some(s => !s.startsWith('/'))) throw new Error('请每行填写一个完整的绝对路径');
      return config.edit('route', row, next);
    });
    return map.render();
  },
  handleSaveApply: null,
  handleReset() { window.location.reload(); }
});
