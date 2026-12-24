'use strict';
'require baseclass';
'require form';
'require hako.api as api';
'require hako.match as match';
'require hako.form as fields';
'require hako.config as config';
'require hako.ui as controls';

const { list, choices } = fields;
const { show, button } = controls;
const { references, rcode, rcodes, summary } = match;
const options = ['timeout', 'disable_cache', 'disable_optimistic_cache', 'rewrite_ttl', 'client_subnet', 'remove_client_subnet'];
const actions = {
  route: ['server', ...options, 'speculative', 'race'],
  evaluate: ['server', 'tag', ...options, 'speculative'],
  respond: ['race'],
  'route-options': options,
  reject: ['method', 'no_drop', 'race'],
  predefined: ['rcode', 'answer', 'ns', 'extra', 'race']
};
// Validate the actual execution order, including built-ins and nested matches.
function validate(profile, rows) {
  const refs = references(profile);
  const enabled = rows.filter(row => row.extra.enabled);
  const evaluating = enabled.some(row => row.value.action === 'evaluate');
  const tags = new Set();
  for (const { value: rule } of enabled) {
    const action = rule.action || 'route';
    if (['evaluate', 'route'].includes(action) && !refs.servers.includes(rule.server))
      throw new Error('请选择已启用的 DNS 服务器');
    if (action === 'route-options' && !options.some(key => rule[key] || rule[key] === 0))
      throw new Error('请至少设置一项查询参数');
    if (rule.timeout && (!fields.duration.test(rule.timeout) || rule.timeout.startsWith('-'))) throw new Error('timeout 需要带单位的时间');
    if (rule.race && rule.speculative) throw new Error('race 与 speculative 不能同时开启');
    if (rule.client_subnet && rule.remove_client_subnet) throw new Error('client_subnet 与 remove_client_subnet 不能同时设置');
    if (rule.method === 'drop' && rule.no_drop) throw new Error('drop 与 no_drop 不能同时设置');
    let response = false;
    function check(node) {
      if (node.type === 'logical') {
        if (!node.rules?.length) throw new Error('逻辑规则需要至少一条子规则');
        node.rules.forEach(check);
      }
      if (node.match_response) {
        if (!tags.has(node.match_response)) throw new Error('match_response 需要前面有对应的 evaluate 规则');
        response = true;
      } else if (['response_rcode', 'response_answer', 'response_ns', 'response_extra'].some(k => node[k] != null) ||
                 (evaluating && (node.ip_cidr || node.ip_is_private || node.ip_accept_any))) {
        throw new Error('匹配响应需要 match_response');
      }
      if (list(node.rule_set).some(tag => !refs.sets.includes(tag))) throw new Error('规则集不存在或已停用');
      for (const tag of [...list(node.preferred_by), ...Object.keys(node.dns_search_domain || {}), ...Object.keys(node.dns_server_address || {})])
        if (!refs.config.has(tag)) throw new Error('DNS 服务器不可用或不支持此条件：' + tag);
    }
    check(rule);
    if (rule.race && !response) throw new Error('race 需要 match_response');
    if (action === 'respond' && !response && !tags.has(true)) throw new Error('respond 需要前序 evaluate 的响应');
    if (action === 'evaluate') {
      if (rule.tag && tags.has(rule.tag)) throw new Error('重复的 evaluate 标签：' + rule.tag);
      tags.add(rule.tag || true);
    }
  }
}

function actionFields(binding, refs) {
  const { add } = binding;
  add('action', 'action', form.ListValue, { choices: choices(Object.keys(actions)), fallback: 'route', empty: false });
  for (const key of new Set(Object.values(actions).flat())) {
    const enabled = Object.keys(actions).filter(a => actions[a].includes(key));
    const when = { action: new RegExp('^(' + enabled.join('|') + ')$') };
    if (key === 'server') add('action', key, form.ListValue, { when, choices: choices(refs.servers) }).rmempty = false;
    else if (key === 'method') add('action', key, form.ListValue, { when, choices: choices(['default', 'drop']), fallback: 'default' });
    else if (['answer', 'ns', 'extra'].includes(key)) add('action', key, form.DynamicList, { when });
    else if (['tag', 'timeout', 'rewrite_ttl', 'client_subnet', 'rcode'].includes(key)) {
      const opt = add('action', key, form.Value, { when, parse: key === 'rewrite_ttl' ? fields.uint : null, fallback: key === 'rcode' ? 'NOERROR' : '' });
      if (key === 'rewrite_ttl') opt.datatype = 'range(0,4294967295)';
      if (key === 'client_subnet') opt.datatype = 'ipaddr';
      if (key === 'rcode') for (const code of rcodes) opt.value(code);
    } else add('action', key, form.Flag, { when });
  }
}

async function edit(profile, rows, item, logical) {
  const original = item?.value || (logical ? { type: 'logical', mode: 'and', rules: [] } : {});
  const firstBuiltin = rows.findIndex(row => row.extra.builtin);
  const index = item ? rows.indexOf(item) : firstBuiltin < 0 ? rows.length : firstBuiltin;
  const refs = await match.context(profile, 'dns');
  refs.responses = {};
  for (const row of rows.slice(0, index)) {
    if (!row.extra.enabled || row.value.action !== 'evaluate') continue;
    const tag = row.value.tag;
    refs.responses[tag ? 'tag:' + tag : 'true'] = tag || 'true（最近一次未命名的预查询）';
  }

  const part = match.tree(refs, (binding, old) => {
    actionFields(binding, refs);
    return next => {
      if (binding.get('action') !== (old.action || 'route')) delete next.strategy;
      if (next.rcode != null) next.rcode = rcode(next.rcode);
    };
  });
  const draft = await part(original, true);
  const title = item?.extra.builtin ? '编辑内置 DNS 规则' : (item ? '编辑' : '新增') + ' DNS ' + (original.type === 'logical' ? '逻辑规则' : '普通规则');
  show(title, draft.node, async () => {
    const value = await draft.read();
    const op = config.edit('dns_rule', item, value, 'dns_rule_' + Date.now());
    if (!op) return false;
    const proposed = rows.slice();
    const ops = [op];
    if (item) proposed[index] = { ...item, value };
    else {
      proposed.splice(index, 0, { id: op.id, value, extra: { enabled: true } });
      if (index < rows.length) ops.push({ action: 'order', kind: 'dns_rule', ids: proposed.map(s => s.id) });
    }
    validate(profile, proposed);
    return config.save(profile, ops);
  });
}

function panel(profile) {
  const map = controls.profileMap(profile);
  const rows = profile.items.filter(s => s.kind === 'dns_rule').map(match.tableRow);
  const custom = rows.filter(s => !s.extra.builtin);
  const columns = [
    ...match.columns,
    ['动作', s => s.value.action || 'route'], ['服务器', s => s.value.server || '—'],
    ['状态', s => s.extra.enabled ? '启用' : '停用']
  ];
  const kind = 'dns_rule';
  async function commit(next, op) {
    validate(profile, next);
    return config.save(profile, op);
  }
  function toggle(row) {
    const extra = { enabled: !row.extra.enabled };
    return commit(rows.map(s => s === row ? { ...s, extra } : s), { action: 'set', kind, id: row.id, extra });
  }
  function remove(row) {
    show('删除 DNS 规则', E('p', {}, ['确定删除「' + summary(row.value) + '」吗？']),
      () => commit(rows.filter(s => s !== row), { action: 'delete', kind, id: row.id }), '删除');
  }
  async function restore() {
    const { items } = await api.call('config_defaults', { kind });
    if (!items?.length) throw new Error('默认模板中没有 DNS 规则');
    validate(profile, items);
    show('恢复默认 DNS 规则', E('p', {}, '将删除当前所有自定义 DNS 规则，并恢复默认内置规则。'),
      () => config.save(profile, { kind, action: 'restore' }), '确认恢复');
  }
  async function reorder(sorted) {
    // Only fill the custom slots, keeping every built-in rule at its original position.
    let index = 0;
    const next = rows.map(row => row.extra.builtin ? row : sorted[index++]);
    await commit(next, { kind, action: 'order', ids: next.map(row => row.id) });
    rows.splice(0, rows.length, ...next);
  }
  const buttons = row => [
    button(_('Edit'), () => edit(profile, rows, row)),
    button(row.extra.enabled ? '停用' : '启用', () => toggle(row), 'neutral'),
    !row.extra.builtin && button(_('Delete'), () => remove(row), 'remove')
  ];
  controls.grid(map, 'rules', 'DNS 规则', custom, columns, buttons, () => controls.actions(
    button('添加普通规则', () => edit(profile, rows, null, false), 'add'),
    button('添加逻辑规则', () => edit(profile, rows, null, true), 'add')), reorder);
  controls.grid(map, 'defaults', '内置 DNS 规则', rows.filter(s => s.extra.builtin), columns, buttons,
    () => controls.actions(button('恢复默认规则', restore, 'reset')));
  return { map };
}

return baseclass.extend({ panel });
