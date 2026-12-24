'use strict';
'require view';
'require form';
'require hako.profile as api';
'require hako.fields as fields';
'require hako.route as route';
'require hako.match as match';

const { button, grid, list, actions } = fields;
const kinds = { remote: '远程', local: '本地', inline: '内联' };
const kind = 'rule_set';

function infer(value) {
  try {
    const path = decodeURIComponent(new URL((value.url || value.path || '').trim(), 'file:///').pathname);
    if (path.endsWith('.json')) return 'source';
    if (path.endsWith('.srs')) return 'binary';
  } catch {}
  return '';
}

async function inlineEditor(profile, binding, old) {
  const refs = await match.context(profile, 'inline');
  const part = match.tree(refs);
  const rules = new Set();
  const box = E('div');
  const controls = actions(
    button('添加普通规则', () => add({}), 'add'),
    button('添加逻辑规则', () => add({ type: 'logical', mode: 'and', rules: [] }), 'add')
  );
  box.append(controls);
  async function add(value) {
    const rule = await part(value, false);
    rules.add(rule);
    rule.node.append(button('移除规则', () => { rule.node.remove(); rules.delete(rule); }, 'remove'));
    controls.before(rule.node);
  }
  for (const rule of list(old.rules)) await add(rule);
  const opt = binding.section.option(form.DummyValue, 'rules', '无头规则');
  opt.depends('type', 'inline');
  opt.renderWidget = () => box;
  return () => Promise.all([...rules].map(r => r.read()));
}

async function edit(profile, sets, item, copy) {
  const old = item?.value || { type: 'remote' };
  const source = { ...old, type: old.type || 'inline' };
  if (copy) source.tag = api.nextTag(sets, source.tag);
  const binding = fields.editor('set', source);
  const { add, get } = binding;
  add(null, 'type', form.ListValue, null, kinds);
  fields.nameOption(binding, null, sets, copy ? null : item);
  add(null, 'format', form.ListValue, { type: /^(remote|local)$/ }, { '': '自动识别', binary: 'binary', source: 'source' });
  const remote = { type: 'remote' };
  add(null, 'url', form.Value, remote).rmempty = false;
  add(null, 'initial_path', form.Value, remote);
  add(null, 'http_client', form.ListValue, remote, route.httpClients(profile, true));
  binding.timing(null, 'update_interval', 'h', '24').depends(remote);
  add(null, 'path', form.Value, { type: 'local' }).rmempty = false;
  const rules = await inlineEditor(profile, binding, old);
  return binding.open((copy ? '复制' : item ? '编辑' : '添加') + '规则集', async () => {
    const next = binding.read(old, () => true);
    const type = get('type');
    if (type === 'inline') {
      const result = await rules();
      if (!result.length) throw new Error('请至少添加一条无头规则');
      if (!fields.same(result, list(old.rules))) next.rules = result;
    } else {
      delete next.rules;
      if (type === 'remote') {
        if (!/^https?:\/\/\S+$/i.test(next.url) || !new URL(next.url).hostname) throw new Error('请输入有效的 HTTP 或 HTTPS 地址');
        if (next.initial_path && !/^\/.+/.test(next.initial_path)) throw new Error('请填写初始规则集的绝对路径');
        if (!item || old.type !== type || !get('update_interval').trim()) next.update_interval = next.update_interval || '24h';
      } else if (!/^\/.+/.test(next.path)) throw new Error('请填写本地规则集文件的绝对路径');
      if (!next.format && !infer(next)) throw new Error('无法通过扩展名识别格式，请选择 binary 或 source');
    }
    const op = api.edit(kind, copy ? null : item, next, 'rule_set_' + Date.now());
    if (copy) op.extra = { enabled: item.extra.enabled };
    return api.save(profile, op);
  });
}

async function remove(profile, row) {
  const tag = row.value.tag;
  const refers = rule => list(rule.rule_set).includes(tag) || (rule.rules || []).some(refers);
  const { items } = await api.read('inbound');
  if (profile.items.some(s => ['dns_rule', 'route_rule'].includes(s.kind) && refers(s.value)) ||
      items.some(s => [s.value.route_address_set, s.value.route_exclude_address_set].some(v => list(v).includes(tag))))
    throw new Error('请先修改引用此规则集的路由规则、DNS 规则或入站配置。');
  fields.show('删除规则集', E('p', {}, ['确认删除「' + tag + '」吗？']),
    () => api.save(profile, { kind, action: 'delete', id: row.id }), '删除');
}

return view.extend({
  load() { return api.read(); },
  render(profile) {
    const map = new form.JSONMap({}, 'Hako · 规则集');
    const sets = profile.items.filter(s => s.kind === kind);
    grid(map, 'sets', '规则集', sets, [
      ['名称', s => s.value.tag], ['类型', s => kinds[s.value.type || 'inline']],
      ['格式', s => s.value.format || infer(s.value) || '—'],
      ['值', s => s.value.type === 'remote' ? s.value.url : s.value.type === 'local' ? s.value.path : list(s.value.rules).length + ' 条规则']
    ], row => [
      button('编辑', () => edit(profile, sets, row)), button('复制', () => edit(profile, sets, row, true), 'neutral'),
      button('删除', () => remove(profile, row), 'remove')
    ], () => actions(button('添加规则集', () => edit(profile, sets), 'add')));
    return map.render();
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
