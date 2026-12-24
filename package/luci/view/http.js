'use strict';
'require view';
'require form';
'require ui';
'require hako.profile as profiles';
'require hako.fields as fields';
'require hako.client as client';

const versions = { '1': 'HTTP/1.1', '2': 'HTTP/2', '3': 'HTTP/3' };

async function edit(profile, clients, item) {
  const old = item?.value || { version: 2 };
  const map = new form.JSONMap({ client: {} });
  const section = map.section(form.NamedSection, 'client', 'client');
  section.tab('basic', '基础');
  section.tab('tls', 'TLS');
  section.tab('dial', '拨号字段');
  const binding = fields.bind(map, section, old);
  const { add, get } = binding;
  const tag = add('basic', 'tag');
  tag.rmempty = false;
  tag.validate = (_, name) => !!name.trim() && !clients.some(c => c !== item && c.value.tag === name.trim()) || '请填写唯一的名称';
  add('basic', 'version', form.ListValue, null, versions, '2');
  add('basic', 'disable_version_fallback', form.Flag);
  add('basic', 'headers', form.DynamicList);
  const transport = client.httpFields(binding, 'client');
  client.tlsFields(binding, false);
  const detour = client.dialFields(binding, profile, item);
  fields.show(item ? '编辑 HTTP 客户端' : '新增 HTTP 客户端', await map.render(), async () => {
    map.checkDepends();
    await map.parse();
    const next = binding.read(old, tab => tab === 'basic');
    transport(next);
    client.checkTls(next, get('version') === '3');
    detour(next);
    return profiles.save(profile, profiles.edit('http_client', item, next, 'http_client_' + Date.now()));
  });
}

return view.extend({
  load() { return profiles.read(); },

  render(profile) {
    const clients = profile.items.filter(s => s.kind === 'http_client');
    const data = clients.map(({ id, value }) => {
      const ref = value.detour;
      const option = ref?.peer || ref?.exit_node;
      return { '.name': id, tag: value.tag, version: versions[value.version || 2],
        detour: option ? ref.tag + ' · ' + option : ref?.tag || ref || '—' };
    });
    const map = new form.JSONMap({ clients: data }, 'Hako · 内核设置');
    const grid = map.section(form.GridSection, 'clients', 'HTTP 客户端');
    grid.anonymous = true;
    grid.addremove = true;
    grid.option(form.DummyValue, 'tag', '名称');
    grid.option(form.DummyValue, 'version', 'HTTP 版本');
    grid.option(form.DummyValue, 'detour', '出站');
    grid.handleAdd = () => edit(profile, clients);
    grid.renderMoreOptionsModal = id => edit(profile, clients, clients.find(c => c.id === id));
    if (clients.length === 1) {
      grid.renderRowActions = function(id) {
        const cell = form.GridSection.prototype.renderRowActions.call(this, id);
        cell.querySelector('.cbi-button-remove')?.remove();
        return cell;
      };
    }
    grid.handleRemove = id => {
      if (clients.length <= 1) return;
      const tag = clients.find(c => c.id === id).value.tag;
      const used = profile.items.some(({ kind, value }) =>
        (kind === 'route' && value.default_http_client === tag) ||
        (kind === 'rule_set' && value.http_client === tag) || value.dashboard?.http_client === tag || value.realm?.http_client === tag);
      if (used) return ui.addNotification(null, E('p', {}, '请先修改引用此 HTTP 客户端的配置。'), 'error');
      fields.show('删除 HTTP 客户端', E('p', {}, ['确定删除「' + tag + '」吗？']),
        () => profiles.save(profile, { action: 'delete', kind: 'http_client', id }), '删除');
    };
    return map.render();
  },

  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
