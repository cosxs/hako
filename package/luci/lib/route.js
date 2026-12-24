'use strict';
'require baseclass';
'require form';
'require hako.form as fields';
'require hako.client as client';
'require hako.outbound as outbound';
'require hako.match as match';

const { choices, list } = fields;
const strategies = { prefer_ipv4: '优先 IPv4', prefer_ipv6: '优先 IPv6', ipv4_only: '仅 IPv4', ipv6_only: '仅 IPv6' };
const routes = { action: /^(route|bypass|route-options)$/ };

// Resolve implicit defaults before building choice objects. Integer-like
// property names are enumerated first, regardless of configuration order.
function httpClientOptions(profile, inherit = false) {
  const clients = profile.items.filter(s => s.kind === 'http_client' && s.extra.enabled).map(s => s.value.tag);
  if (!inherit) return { choices: choices(clients), empty: false, fallback: clients[0] };
  const selected = profile.items.find(s => s.kind === 'route')?.value.default_http_client;
  const name = selected || clients[0];
  return { choices: { '': name ? '继承（' + name + '）' : '未定义 HTTP 客户端', ...choices(clients) } };
}

function servers(profile) {
  return choices(profile.items.filter(s => s.kind === 'dns_server' && s.extra.enabled && s.value.type !== 'fakeip').map(s => s.value.tag));
}

function destinations(profile) {
  const tags = [];
  for (const item of profile.items) {
    if (!['outbound', 'endpoint'].includes(item.kind) || !item.extra.enabled || item.value.type === 'shadowtls') continue;
    if (item.extra.subscription?.policy_path && profile.groups && !Object.hasOwn(profile.groups.members, item.id)) continue;
    if (item.value.tag) tags.push(item.value.tag);
  }
  for (const group of Object.values(profile.groups?.nodes || {}))
    for (const node of group) if (!node.hidden) tags.push(node.tag);
  return tags;
}

function actionFields(profile, binding, old) {
  const { add, get } = binding;
  const available = destinations(profile);
  const defaultTag = available.includes('DIRECT') ? 'DIRECT' : available[0];
  const types = ['route', 'bypass', 'reject', 'hijack-dns', 'route-options', 'sniff', 'resolve'];
  const action = add('action', 'action', form.ListValue, { choices: choices(types), fallback: 'route', empty: false });
  const finish = client.outbound(binding, profile, old, 'action', 'outbound', { action: /^(route|bypass)$/ },
    { '': '不指定', ...choices(available) }, !old.action || old.action === 'route' ? defaultTag : '');
  add('action', 'override_address', form.Value, { when: routes });
  binding.number('action', 'override_port', { when: routes, min: 1, max: 65535 });
  add('action', 'network_strategy', form.ListValue, { when: routes, choices: choices(['default', 'hybrid', 'fallback']), fallback: 'default' });
  add('action', 'fallback_delay', form.Value, { when: routes });
  add('action', 'udp_disable_domain_unmapping', form.Flag, { when: routes });
  add('action', 'udp_connect', form.Flag, { when: routes });
  add('action', 'udp_timeout', form.Value, { when: routes, parse: fields.time });
  add('action', 'tls_fragment', form.ListValue, { when: routes, choices: choices(['segment', 'disorder', 'record']) });
  add('action', 'tls_fragment_fallback_delay', form.Value, { when: { ...routes, tls_fragment: 'segment' } });
  add('action', 'tls_spoof', form.Value, { when: routes });
  add('action', 'tls_spoof_method', form.ListValue, { when: { ...routes, tls_spoof: /.+/ }, choices: choices(['wrong-sequence', 'wrong-checksum', 'wrong-ack', 'wrong-md5', 'wrong-timestamp']), fallback: 'wrong-sequence' });

  add('action', 'method', form.ListValue, { when: { action: 'reject' }, choices: choices(['default', 'drop', 'reply']), fallback: 'default' });
  add('action', 'no_drop', form.Flag, { when: { action: 'reject', method: /^(default|reply|)$/ } });
  add('action', 'sniffer', form.MultiValue, { when: { action: 'sniff' }, choices: choices(match.protocols) });
  add('action', 'timeout', form.Value, { when: { action: /^(resolve|sniff)$/ } });
  const resolve = { action: 'resolve' };
  add('action', 'server', form.ListValue, { when: resolve, choices: { '': '按 DNS 规则', ...servers(profile) } });
  add('action', 'route_only', form.Flag, { when: resolve });
  add('action', 'strategy', form.ListValue, { when: resolve, choices: strategies });
  add('action', 'disable_cache', form.Flag, { when: resolve });
  add('action', 'disable_optimistic_cache', form.Flag, { when: resolve });
  binding.number('action', 'rewrite_ttl', { when: resolve });
  add('action', 'client_subnet', form.Value, { when: resolve }).datatype = 'ipaddr';

  let previous = old.action || 'route';
  action.onchange = (_, sid, value) => {
    if (['sniff','resolve'].includes(value) && value !== previous)
      binding.fields.timeout.opt.getUIElement(sid).setValue('');
    if (value === 'route' && !get('outbound') && defaultTag)
      binding.fields.outbound.opt.getUIElement(sid).setValue(defaultTag);
    previous = value;
  };
  return next => {
    const action = get('action');
    if (action === 'route' || action === 'bypass') {
      if (action === 'route' && !get('outbound')) throw new Error('请选择出站');
      if (get('outbound') && !next.outbound) next.outbound = get('outbound');
      finish(next);
    }
    if (action === 'route-options' && !['override_address', 'override_port', 'network_strategy', 'fallback_delay',
      'udp_disable_domain_unmapping', 'udp_connect', 'udp_timeout', 'tls_fragment', 'tls_spoof'].some(k => next[k]))
      next.network_strategy = 'default';
    for (const key of ['timeout', 'udp_timeout', 'fallback_delay', 'tls_fragment_fallback_delay']) {
      if (next[key] && (!fields.duration.test(next[key]) || next[key].startsWith('-')))
        throw new Error(key + ' 请填写带单位的时间，如 300ms 或 5s');
    }
    if (routes.action.test(action)) {
      if (next.tls_fragment !== 'segment' && old.tls_fragment_fallback_delay != null)
        next.tls_fragment_fallback_delay = old.tls_fragment_fallback_delay;
      if (!next.tls_spoof && old.tls_spoof_method) next.tls_spoof_method = old.tls_spoof_method;
    }
  };
}

function validate(value, refs) {
  for (const tag of list(value.preferred_by))
    if (!refs.endpoints.includes(tag)) throw new Error('端点不存在或已停用：' + tag);
  for (const tag of list(value.rule_set))
    if (!refs.sets.includes(tag)) throw new Error('规则集不存在或已停用：' + tag);
  for (const rule of value.rules || []) validate(rule, refs);
}

function target(value) {
  if (value.action === 'resolve') return value.server || '按 DNS 规则';
  return outbound.label(value.outbound) || '—';
}

return baseclass.extend({ httpClientOptions, servers, destinations, actionFields, validate, target });
