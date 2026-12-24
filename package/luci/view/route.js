'use strict';
'require view';
'require form';
'require hako.profile as api';
'require hako.fields as fields';
'require hako.client as client';
'require hako.route as route';

return view.extend({
  load() { return api.read(); },
  render(profile) {
    const row = profile.items.find(s => s.kind === 'route');
    const source = row?.value || {};
    const map = new form.JSONMap({ route: {} }, 'Hako · 路由设置');
    const section = map.section(form.NamedSection, 'route', 'route', '路由');
    section.tab('basic', '基础');
    section.tab('advanced', '高级配置');
    const b = fields.bind(map, section, source);
    const available = route.destinations(profile);
    const choices = { '': Object.keys(available)[0] || '直连（未配置出站）', ...available };
    const finish = client.outbound(b, profile, source, 'basic', 'final', {}, choices);
    b.add('basic', 'default_http_client', form.ListValue, null, route.httpClients(profile, false));
    b.add('basic', 'default_domain_resolver', form.ListValue, null, route.servers(profile));
    client.resolverFields((...args) => b.add('basic', ...args), 'default_domain_resolver');
    b.add('advanced', 'auto_detect_interface', form.Flag);
    b.add('advanced', 'default_interface');
    b.add('advanced', 'default_mark');
    b.add('advanced', 'find_process', form.Flag);
    b.add('advanced', 'find_neighbor', form.Flag);
    b.add('advanced', 'dhcp_lease_files', form.DynamicList);
    this.handleSave = () => fields.submit(map, profile, () => {
      const next = b.read(source);
      finish(next);
      if (fields.list(next.dhcp_lease_files).some(s => !s.startsWith('/'))) throw new Error('请每行填写一个完整的绝对路径');
      return api.edit('route', row, next);
    });
    return map.render();
  },
  handleSaveApply: null,
  handleReset() { window.location.reload(); }
});
