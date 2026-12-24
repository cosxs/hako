'use strict';
'require view';
'require form';
'require hako.profile as api';
'require hako.fields as fields';
'require hako.route as route';
'require hako.match as match';
'require hako.outbound as outbound';

const { button, actions, grid, show } = fields;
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
    const op = api.edit(kind, copy ? null : row, value, 'route_rule_' + Date.now());
    if (!copy) return api.save(profile, op);
    const ids = rows.map(s => s.id);
    ids.splice(rows.indexOf(row) + 1, 0, op.id);
    op.extra = { enabled: row.extra.enabled };
    return api.save(profile, [op, { kind, action: 'order', ids }]);
  });
}

async function restore(profile) {
  const { items } = await api.call('config_defaults', { kind });
  if (!items?.length) throw new Error('未能读取默认路由规则');
  const refs = await match.context(profile, 'route');
  const tags = route.destinations(profile);
  for (const { value } of items) {
    route.validate(value, refs);
    if (value.outbound && !Object.hasOwn(tags, outbound.ref(value.outbound))) throw new Error('默认出站不可用：' + outbound.label(value.outbound));
    if (value.server && !refs.servers.includes(value.server)) throw new Error('默认 DNS 服务器不可用：' + value.server);
  }
  show('恢复默认路由规则', E('p', {}, '将替换全部自定义路由规则并恢复默认分流。路由设置、规则集和 DNS 规则保持不变。'),
    () => api.save(profile, { kind, action: 'restore' }), '确认恢复');
}

return view.extend({
  load() { return api.read(); },
  render(profile) {
    const map = new form.JSONMap({}, 'Hako · 路由规则');
    const all = profile.items.filter(s => s.kind === kind);
    const custom = all.filter(s => !s.extra.builtin);
    const builtin = all.filter(s => s.extra.builtin);
    const summary = s => (s.value.invert ? 'NOT ' : '') + match.summary(s.value, true);
    async function move(row, step) {
      const ids = custom.map(s => s.id);
      const index = ids.indexOf(row.id);
      ids.splice(index, 1);
      ids.splice(index + step, 0, row.id);
      await api.save(profile, { kind, action: 'order', ids });
      window.location.reload();
    }
    function remove(row) {
      show('删除路由规则', E('p', {}, ['确认删除「' + summary(row) + '」吗？']),
        () => api.save(profile, { kind, id: row.id, action: 'delete' }), '删除');
    }
    const common = [['动作', s => s.value.action || 'route'], ['出站', s => route.target(s.value)]];
    grid(map, 'rules', '自定义规则', custom, [
      ['状态', s => s.extra.enabled ? '启用' : '停用'], ['匹配条件', summary], ...common
    ], row => {
      const index = custom.indexOf(row);
      return [
        button('编辑', () => edit(profile, custom, row)),
        button(row.extra.enabled ? '停用' : '启用', async () => {
          await api.save(profile, { kind, id: row.id, action: 'set', extra: { enabled: !row.extra.enabled } });
          window.location.reload();
        }, 'neutral'),
        outbound.menu('规则操作 ' + (index + 1), [
          index > 0 && ['上移', () => move(row, -1)],
          index + 1 < custom.length && ['下移', () => move(row, 1)],
          ['复制', () => edit(profile, custom, row, false, true)],
          ['删除', () => remove(row)]
        ])
      ];
    }, () => actions(button('添加普通规则', () => edit(profile, custom), 'add'),
      button('添加逻辑规则', () => edit(profile, custom, null, true), 'add')));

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
    table.renderSectionAdd = () => actions(button('恢复默认规则', () => restore(profile), 'reset'));
    return map.render();
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
