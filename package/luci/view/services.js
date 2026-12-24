'use strict';
'require view';
'require form';
'require ui';
'require hako.config as config';
'require hako.derp as derp';
'require hako.form as fields';
'require hako.network as net';
'require hako.tabs as tabs';
'require hako.ui as controls';

function api(profile) {
  const item = profile.items.find(s => s.kind === 'service' && s.value.type === 'api');
  const old = item?.value || { type: 'api' };
  const map = controls.profileMap(profile, { api: {} });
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
      return controls.show('删除 sing-box API 服务', E('p', {}, '监听地址和端口均为空。将从当前配置文件删除此服务的密钥、监听字段和面板配置。'),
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
      return config.edit('service', item, next, 'api');
    });
  };
  return { map, save };
}

return view.extend({
  load() { return config.read(); },
  render(profile) {
    return tabs.render(profile, [
      ['api', 'sing-box API', api],
      ['derp', 'DERP', derp.panel]
    ]);
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
