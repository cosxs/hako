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

async function edit(profile, row, logical) {
  if (row?.extra.builtin) throw new Error('内置路由规则不可修改');
  const old = row?.value || (logical ? { type: 'logical', mode: 'and', rules: [] } : {});
  const refs = await match.context(profile, 'route');
  const part = match.tree(refs, (b, source) => route.actionFields(profile, b, source));
  const draft = await part(old, true);
  show((row ? '编辑' : '新增') + (old.type === 'logical' ? '逻辑规则' : '普通规则'), draft.node, async () => {
    const value = await draft.read();
    route.validate(value, refs);
    return config.save(profile, config.edit(kind, row, value, 'route_rule_' + Date.now()));
  });
}

function list(profile) {
  const map = controls.profileMap(profile);
  const all = profile.items.filter(s => s.kind === kind);
  const custom = all.filter(s => !s.extra.builtin).map(match.tableRow);
  const builtin = all.filter(s => s.extra.builtin);
  function remove(row) {
    show('删除路由规则', E('p', {}, ['确认删除「' + match.summary(row.value, true) + '」吗？']),
      () => config.save(profile, { kind, id: row.id, action: 'delete' }), '删除');
  }
  grid(map, 'rules', '自定义规则', custom, [
    ['状态', s => s.extra.enabled ? '启用' : '停用'],
    ...match.columns,
    ['动作', s => s.value.action || 'route'], ['出站', s => route.target(s.value)]
  ], row => [
    button('编辑', () => edit(profile, row)),
    button(row.extra.enabled ? '停用' : '启用', () =>
      config.save(profile, { kind, id: row.id, action: 'set', extra: { enabled: !row.extra.enabled } }), 'neutral'),
    button('删除', () => remove(row), 'remove')
  ], () => actions(button('添加普通规则', () => edit(profile), 'add'),
    button('添加逻辑规则', () => edit(profile, null, true), 'add')),
    rows => config.save(profile, { kind, action: 'order', ids: rows.map(s => s.id) }));

  const rows = builtin.map(s => {
    const keys = Object.keys(s.value).filter(key => !['action', 'outbound', 'server'].includes(key));
    return { '.name': s.id, key: keys.join(', ') || 'ALL',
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

function domainResolver(binding, profile) {
  const key = 'default_domain_resolver';
  const opt = binding.add(null, key, form.ListValue, { choices: route.servers(profile), member: 'server' });
  const original = binding.source[key];
  const initial = typeof original === 'string' ? {} : original || {};
  let draft = initial;

  const configure = button('配置', () => {
    const editor = fields.editor('resolver', draft);
    client.resolverFields((...args) => editor.add(null, ...args));
    return editor.open('默认域名解析器', () => {
      draft = editor.read(draft);
      // Keep the draft when a sibling tab saves and refreshes the profile.
      configure.dataset.changed = String(!fields.same(draft, initial));
    }, '确定');
  }, 'edit', profile.readonly || !original);
  const render = opt.renderWidget.bind(opt);
  opt.renderWidget = (...args) => {
    const selector = render(...args);
    selector.classList.add('control-group');
    return E('div', { class: 'control-group' }, [selector, configure]);
  };
  opt.onchange = (_, sid, server) => { configure.disabled = profile.readonly || !server; };

  return next => {
    if (next[key] && !fields.same(draft, initial))
      next[key] = { ...draft, server: binding.get(key) };
  };
}

function settings(profile) {
  const row = profile.items.find(s => s.kind === 'route');
  const source = row?.value || {};
  const map = controls.profileMap(profile, { route: {} });
  const section = map.section(form.NamedSection, 'route', 'route', '路由');
  const b = fields.bind(map, section, source);
  const available = route.destinations(profile);
  const finish = client.outbound(b, profile, source, null, 'final', {}, fields.choices(available), available[0]);
  b.add(null, 'default_http_client', form.ListValue, route.httpClientOptions(profile));
  const applyResolver = domainResolver(b, profile);
  b.add(null, 'auto_detect_interface', form.Flag);
  b.add(null, 'default_interface');
  b.add(null, 'default_mark', form.Value, { parse: fields.mark });
  b.add(null, 'find_process', form.Flag);
  b.add(null, 'find_neighbor', form.Flag);
  b.add(null, 'dhcp_lease_files', form.DynamicList);
  const save = () => fields.submit(map, profile, () => {
    const next = b.read(source);
    finish(next);
    applyResolver(next);
    if (fields.list(next.dhcp_lease_files).some(s => !s.startsWith('/'))) throw new Error('请每行填写一个完整的绝对路径');
    return config.edit('route', row, next);
  });
  return { map, save };
}

return view.extend({
  load() { return config.read(); },
  render(profile) {
    return tabs.render(profile, [
      ['list', '规则', list],
      ['sets', '规则集', sets.panel],
      ['settings', '设置', settings]
    ]);
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
