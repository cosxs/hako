'use strict';
'require view';
'require form';
'require hako.form as fields';
'require hako.route as route';
'require hako.rulesets as sets';
'require hako.tabs as tabs';
'require hako.client as client';
'require hako.match as match';
'require hako.config as config';
'require hako.ui as controls';

const { button, actions, grid, show } = controls;
const kind = 'route_rule';

async function edit(profile, rows, row, logical, copy) {
  if (row?.extra.builtin) throw new Error('内置路由规则不可修改');
  const old = row?.value || (logical ? { type: 'logical', mode: 'and', rules: [] } : {});
  const refs = await match.context(profile, 'route');
  const part = match.tree(refs, (b, source) => route.actionFields(profile, b, source));
  const draft = await part(old, true);
  show((copy ? '复制' : row ? '编辑' : '新增') + (old.type === 'logical' ? '逻辑规则' : '普通规则'), draft.node, async () => {
    const value = await draft.read();
    route.validate(value, refs);
    const op = config.edit(kind, copy ? null : row, value, 'route_rule_' + Date.now());
    if (!copy) return config.save(profile, op);
    const ids = rows.map(s => s.id);
    ids.splice(rows.indexOf(row) + 1, 0, op.id);
    op.extra = { enabled: row.extra.enabled };
    return config.save(profile, [op, { kind, action: 'order', ids }]);
  });
}

function list(profile) {
  const map = controls.profileMap(profile);
  const all = profile.items.filter(s => s.kind === kind);
  const custom = all.filter(s => !s.extra.builtin);
  const builtin = all.filter(s => s.extra.builtin);
  const summary = s => (s.value.invert ? 'NOT ' : '') + match.summary(s.value, true);
  function remove(row) {
    show('删除路由规则', E('p', {}, ['确认删除「' + summary(row) + '」吗？']),
      () => config.save(profile, { kind, id: row.id, action: 'delete' }), '删除');
  }
  const common = [['动作', s => s.value.action || 'route'], ['出站', s => route.target(s.value)]];
  grid(map, 'rules', '自定义规则', custom, [
    ['状态', s => s.extra.enabled ? '启用' : '停用'], ['匹配条件', summary], ...common
  ], (row, index) => [
    button('编辑', () => edit(profile, custom, row)),
    button(row.extra.enabled ? '停用' : '启用', () =>
      config.save(profile, { kind, id: row.id, action: 'set', extra: { enabled: !row.extra.enabled } }), 'neutral'),
    controls.menu('规则操作 ' + (index + 1), [
      ['复制', () => edit(profile, custom, row, false, true)],
      ['删除', () => remove(row)]
    ])
  ], () => actions(button('添加普通规则', () => edit(profile, custom), 'add'),
    button('添加逻辑规则', () => edit(profile, custom, null, true), 'add')),
    rows => config.save(profile, { kind, action: 'order', ids: rows.map(s => s.id) }));

  const rows = builtin.map(s => {
    const keys = Object.keys(s.value).filter(key => !['action', 'outbound', 'server'].includes(key));
    return { '.name': s.id, key: keys.join(', ') || '全部匹配',
      value: keys.map(key => fields.list(s.value[key]).join(', ')).join(' · ') || '—',
      action: s.value.action || 'route', target: route.target(s.value) };
  });
  for (const row of rows) {
    map.data.add('json', 'builtin', row['.name']);
    for (const k of ['key', 'value', 'action', 'target']) map.data.set('json', row['.name'], k, row[k]);
  }
  const table = map.section(form.TableSection, 'builtin', '内置路由规则');
  table.anonymous = true;
  for (const [k, title] of Object.entries({ key: '匹配条件', value: '参数', action: '动作', target: '出站' }))
    table.option(form.DummyValue, k, title);
  return { map };
}

function settings(profile) {
  const row = profile.items.find(s => s.kind === 'route');
  const source = row?.value || {};
  const map = controls.profileMap(profile, { route: {} });
  const section = map.section(form.NamedSection, 'route', 'route', '路由');
  section.tab('basic', '基础');
  section.tab('advanced', '高级配置');
  const b = fields.bind(map, section, source);
  const available = route.destinations(profile);
  const finish = client.outbound(b, profile, source, 'basic', 'final', {}, fields.choices(available), available[0]);
  b.add('basic', 'default_http_client', form.ListValue, route.httpClientOptions(profile));
  b.add('basic', 'default_domain_resolver', form.ListValue, { choices: route.servers(profile), member: 'server' });
  client.resolverFields((...args) => b.add('basic', ...args), 'default_domain_resolver');
  b.add('advanced', 'auto_detect_interface', form.Flag);
  b.add('advanced', 'default_interface');
  b.add('advanced', 'default_mark', form.Value, { parse: fields.mark });
  b.add('advanced', 'find_process', form.Flag);
  b.add('advanced', 'find_neighbor', form.Flag);
  b.add('advanced', 'dhcp_lease_files', form.DynamicList);
  const save = () => fields.submit(map, profile, () => {
    const next = b.read(source);
    finish(next);
    if (fields.list(next.dhcp_lease_files).some(s => !s.startsWith('/'))) throw new Error('请每行填写一个完整的绝对路径');
    return config.edit('route', row, next);
  });
  return { map, save };
}

return view.extend({
  load() { return config.read(); },
  async render(profile) {
    const root = await tabs.render(profile, [
      ['list', '规则', list],
      ['sets', '规则集', sets.panel],
      ['settings', '设置', settings]
    ]);
    // Leave LuCI's stacked mobile layout intact while fitting the full resolver paths.
    root.prepend(E('style', {}, [
      '#cbi-hako-settings [data-tab="basic"] label.cbi-value-title { flex-basis:24em; overflow-wrap:anywhere }'
    ]));
    return root;
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
