'use strict';
'require baseclass';
'require hako.form as fields';
'require hako.config as config';
'require hako.ui as controls';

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
    if (endpoint && (tag === 'dns-in' || profile.items.some(s => s.kind === 'inbound' && s.value.tag === tag))) return '端点标签已被入站使用';
    return true;
  };
}

async function toggle(profile, item) {
  if (item.extra.enabled) await config.checkReferences(profile, item);
  await config.save(profile, { kind: item.kind, id: item.id, action: 'set', extra: { enabled: !item.extra.enabled } });
  window.location.reload();
}

async function remove(profile, item, title) {
  await config.checkReferences(profile, item);
  const members = profile.items.filter(s => s.kind === 'outbound' && isGroup(s.value) &&
    [...fields.list(s.value.outbounds), ...fields.list(s.extra.members?.include_other_group), s.value.default]
      .some(value => ref(value) === item.value.tag));
  const note = members.length ? '同时从以下策略组移除：' + members.map(s => s.value.tag).join('、') : '';
  controls.show('删除' + title, E('p', {}, ['确定删除「' + item.value.tag + '」吗？', note]),
    () => config.save(profile, { action: 'delete', kind: item.kind, id: item.id }), '删除');
}

return baseclass.extend({ ref, label, isGroup, subscribed, tags, name, toggle, remove });
