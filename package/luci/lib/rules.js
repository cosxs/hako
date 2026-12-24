'use strict';
'require baseclass';
'require form';
'require ui';
'require rpc';
'require hako.match as match';
'require hako.fields as fields';
'require hako.profile as profiles';

const { list, choices, show, button } = fields;
const defaults = rpc.declare({ object: 'luci.hako', method: 'config_defaults', params: ['kind'], reject: true });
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
  add('action', 'action', form.ListValue, null, choices(Object.keys(actions)), 'route');
  for (const key of new Set(Object.values(actions).flat())) {
    const enabled = Object.keys(actions).filter(a => actions[a].includes(key));
    const when = { action: new RegExp('^(' + enabled.join('|') + ')$') };
    if (key === 'server') add('action', key, form.ListValue, when, choices(refs.servers)).rmempty = false;
    else if (key === 'method') add('action', key, form.ListValue, when, choices(['default', 'drop']), 'default');
    else if (['answer', 'ns', 'extra'].includes(key)) add('action', key, form.DynamicList, when);
    else if (['tag', 'timeout', 'rewrite_ttl', 'client_subnet', 'rcode'].includes(key)) {
      const opt = add('action', key, form.Value, when, null, key === 'rcode' ? 'NOERROR' : '');
      if (key === 'rewrite_ttl') opt.datatype = 'range(0,4294967295)';
      if (key === 'client_subnet') opt.datatype = 'ipaddr';
      if (key === 'rcode') for (const code of rcodes) opt.value(code);
    } else add('action', key, form.Flag, when);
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
    const op = profiles.edit('dns_rule', item, value, 'dns_rule_' + Date.now());
    if (!op) return false;
    const proposed = rows.slice();
    const ops = [op];
    if (item) proposed[index] = { ...item, value };
    else {
      proposed.splice(index, 0, { id: op.id, value, extra: { enabled: true } });
      if (index < rows.length) ops.push({ action: 'order', kind: 'dns_rule', ids: proposed.map(s => s.id) });
    }
    validate(profile, proposed);
    return profiles.save(profile, ops);
  });
}

function sections(map, profile) {
  const rows = profile.items.filter(s => s.kind === 'dns_rule');
  const custom = rows.filter(s => !s.extra.builtin);
  for (const { id, value, extra } of rows) {
    map.data.add('json', extra.builtin ? 'defaults' : 'rules', id);
    const values = {
      enabled: extra.enabled ? '启用' : '停用', match: (value.invert ? 'NOT ' : '') + summary(value),
      action: value.action || 'route', server: value.server || '—'
    };
    for (const key of Object.keys(values)) map.data.set('json', id, key, values[key]);
  }
  async function commit(next, op) {
    validate(profile, next);
    if (await profiles.save(profile, op)) window.location.reload();
  }
  function toggle(row) {
    const extra = { enabled: !row.extra.enabled };
    return commit(rows.map(s => s === row ? { ...s, extra } : s), { action: 'set', kind: 'dns_rule', id: row.id, extra });
  }
  function move(row, offset) {
    const sorted = custom.slice();
    const i = custom.indexOf(row);
    sorted.splice(i, 1);
    sorted.splice(i + offset, 0, row);
    let n = 0;
    const next = rows.map(s => s.extra.builtin ? s : sorted[n++]);
    return commit(next, { action: 'order', kind: 'dns_rule', ids: next.map(s => s.id) });
  }

  for (const builtin of [false, true]) {
    const grid = map.section(form.GridSection, builtin ? 'defaults' : 'rules', builtin ? '内置 DNS 规则' : 'DNS 规则');
    grid.anonymous = true;
    grid.addremove = !builtin;
    for (const [key, label] of Object.entries({ enabled: '状态', match: '匹配条件', action: '动作', server: '服务器' }))
      grid.option(form.DummyValue, key, label);
    grid.renderMoreOptionsModal = id => edit(profile, rows, rows.find(s => s.id === id));
    grid.handleRemove = id => {
      const row = rows.find(s => s.id === id);
      show('删除 DNS 规则', E('p', {}, ['确定删除「' + summary(row.value) + '」吗？']),
        () => commit(rows.filter(s => s !== row), { action: 'delete', kind: 'dns_rule', id }), '删除');
    };
    grid.renderSectionAdd = () => E('div', { class: 'cbi-section-create' }, builtin
      ? [button('恢复默认规则', async () => {
          const result = await defaults('dns_rule');
          if (!result.items?.length) throw new Error('默认模板中没有 DNS 规则');
          validate(profile, result.items);
          show('恢复默认 DNS 规则', E('p', {}, '将删除当前所有自定义 DNS 规则，并恢复默认内置规则。'),
            () => profiles.save(profile, { kind: 'dns_rule', action: 'restore' }), '确认恢复');
        }, 'reset')]
      : [button('添加普通规则', () => edit(profile, rows, null, false), 'add'), ' ',
         button('添加逻辑规则', () => edit(profile, rows, null, true), 'add')]);
    if (!builtin) grid.renderRowActions = function(id) {
      const td = form.GridSection.prototype.renderRowActions.call(this, id);
      const row = custom.find(s => s.id === id);
      const at = custom.indexOf(row);
      const controls = td.lastElementChild;
      if (at > 0) controls.append(button('上移', () => move(row, -1), 'neutral'));
      if (at < custom.length - 1) controls.append(button('下移', () => move(row, 1), 'neutral'));
      controls.prepend(button(row.extra.enabled ? '停用' : '启用', () => toggle(row), 'neutral'));
      return td;
    };
  }
}

return baseclass.extend({ sections });
