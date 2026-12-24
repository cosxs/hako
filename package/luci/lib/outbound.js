'use strict';
'require baseclass';
'require hako.profile as api';
'require hako.fields as fields';

function ref(value) {
  return value?.tag || value || '';
}

function label(value) {
  const option = value?.peer || value?.exit_node;
  return option ? value.tag + ' · ' + option : ref(value);
}

function isGroup(v) {
  return v.type === 'selector' || v.type === 'urltest';
}

function subscribed(profile) {
  return Object.values(profile.groups?.nodes || {}).flat().map(n => n.tag);
}

function tags(profile, except) {
  const local = profile.items.filter(s => s !== except && ['outbound', 'endpoint'].includes(s.kind));
  return new Set([...local.map(s => s.value.tag), ...subscribed(profile),
    ...(profile.subscription_endpoints || []).map(e => e.tag), 'GLOBAL']);
}

function name(binding, profile, item, endpoint = false) {
  const occupied = tags(profile, item);
  const opt = binding.add('basic', 'tag');
  opt.rmempty = false;
  opt.validate = (_, name) => {
    const tag = name.trim();
    if (!tag) return '请填写标签';
    if (occupied.has(tag)) return '该标签已被节点、策略组、订阅或端点使用';
    if (endpoint && (tag === 'dns-in' || profile.inbound_tags?.includes(tag))) return '端点标签已被入站使用';
    return true;
  };
}

async function uses(profile, item) {
  const tag = item.value.tag;
  const { references } = await api.call('config_references', { tag });
  const kinds = item.kind === 'endpoint' ? ['outbound', 'endpoint', 'origin'] : ['outbound', 'group'];
  // The runtime Global group includes every node. Membership is pruned by the
  // native editor, whereas a route, resolver or dialer must be retargeted first.
  const refs = references.filter(r => r.profile === profile.name && kinds.includes(r.kind) &&
    !['outbounds', 'include_other_group', 'default'].includes(r.field));
  if (refs.length) throw new Error('请先修改引用此标签的配置：' +
    [...new Set(refs.map(r => r.source + '.' + r.field))].join('、'));
}

async function toggle(profile, item) {
  if (item.extra.enabled) await uses(profile, item);
  await api.save(profile, { kind: item.kind, id: item.id, action: 'set', extra: { enabled: !item.extra.enabled } });
  window.location.reload();
}

async function remove(profile, item, title) {
  await uses(profile, item);
  const members = profile.items.filter(s => s.kind === 'outbound' && isGroup(s.value) &&
    [...fields.list(s.value.outbounds), ...fields.list(s.extra.members?.include_other_group), s.value.default]
      .some(value => ref(value) === item.value.tag));
  const note = members.length ? '同时从以下策略组移除：' + members.map(s => s.value.tag).join('、') : '';
  fields.show('删除' + title, E('p', {}, ['确定删除「' + item.value.tag + '」吗？', note]),
    () => api.save(profile, { action: 'delete', kind: item.kind, id: item.id }), '删除');
}

// Additional actions use a native dropdown to avoid overflowing the table.
function menu(title, entries) {
  const select = E('select', { class: 'btn cbi-button cbi-button-neutral', 'aria-label': title }, [E('option', { value: '' }, '更多操作')]);
  const methods = entries.filter(Boolean);
  methods.forEach(([label], index) => select.append(E('option', { value: index + 1 }, [label])));
  select.addEventListener('change', async () => {
    const action = methods[Number(select.value) - 1];
    if (!action) return;
    select.value = '';
    select.disabled = true;
    try { await action[1](); }
    catch (error) { fields.notify(error); }
    finally { select.disabled = false; }
  });
  return select;
}

return baseclass.extend({ ref, label, isGroup, subscribed, tags, name, toggle, remove, menu });
