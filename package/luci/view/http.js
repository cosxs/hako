'use strict';
'require view';
'require form';
'require hako.outbound as outbound';
'require hako.form as fields';
'require hako.client as client';
'require hako.config as config';
'require hako.ui as controls';

const versions = { '1': 'HTTP/1.1', '2': 'HTTP/2', '3': 'HTTP/3' };

async function edit(profile, clients, item) {
  const old = item?.value || { version: 2 };
  const binding = fields.editor('client', old, { basic: '基础', tls: 'TLS', dial: '拨号字段' });
  const { add, get } = binding;
  fields.nameOption(binding, 'basic', clients, item);
  add('basic', 'version', form.ListValue, { choices: versions, fallback: '2', empty: false, parse: fields.uint });
  add('basic', 'disable_version_fallback', form.Flag);
  add('basic', 'headers', form.DynamicList, client.headers);
  const transport = client.httpFields(binding, 'client');
  client.tlsFields(binding, false);
  const detour = client.dialFields(binding, profile, item);
  return binding.open(item ? '编辑 HTTP 客户端' : '新增 HTTP 客户端', () => {
    const next = binding.read(old, tab => tab === 'basic');
    transport(next);
    client.checkTls(next, get('version') === '3', old.tls);
    detour(next);
    return config.save(profile, config.edit('http_client', item, next, 'http_client_' + Date.now()));
  });
}

return view.extend({
  load() { return config.read(); },

  render(profile) {
    const clients = profile.items.filter(s => s.kind === 'http_client');
    const map = controls.profileMap(profile, 'Hako · 内核设置');
    async function remove(row) {
      await config.checkReferences(profile, row);
      controls.show('删除 HTTP 客户端', E('p', {}, ['确定删除「' + row.value.tag + '」吗？']),
        () => config.save(profile, { action: 'delete', kind: 'http_client', id: row.id }), '删除');
    }
    const { button, actions } = controls;
    controls.grid(map, 'clients', 'HTTP 客户端', clients, [
      ['名称', s => s.value.tag], ['HTTP 版本', s => versions[s.value.version || 2]],
      ['出站', s => outbound.label(s.value.detour) || '—']
    ], row => [
      button(_('Edit'), () => edit(profile, clients, row)),
      clients.length > 1 && button(_('Delete'), () => remove(row), 'remove')
    ], () => actions(button(_('Add'), () => edit(profile, clients), 'add')));
    return map.render();
  },

  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
