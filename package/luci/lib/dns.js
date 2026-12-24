'use strict';
'require baseclass';
'require form';
'require ui';
'require validation';
'require hako.form as fields';
'require hako.client as client';
'require hako.dns-rules as rules';
'require hako.config as config';
'require hako.ui as controls';

const types = { local: 'Local', udp: 'UDP', tcp: 'TCP', tls: 'TLS', quic: 'QUIC', https: 'HTTPS', h3: 'HTTP/3', tailscale: 'Tailscale' };
const ports = { udp: '53', tcp: '53', tls: '853', quic: '853', https: '443', h3: '443' };
const encrypted = /^(tls|quic|https|h3)$/;
const http = /^(https|h3)$/;
const dialable = /^(local|udp|tcp|tls|quic|https|h3)$/;
const { list } = fields;
const { show, button, actions, grid } = controls;

function editor(profile, row, fake = row?.value.type === 'fakeip') {
  const servers = profile.items.filter(s => s.kind === 'dns_server');
  const active = profile.items.filter(s => s.extra.enabled);
  const endpoints = client.endpoints(profile);
  const tailscale = endpoints.filter(e => e.type === 'tailscale').map(e => e.tag);
  const old = row?.value || {};
  const initial = fake ? { type: 'fakeip', tag: 'Fake IP', inet4_range: '198.18.0.0/15', inet6_range: '2001:2::/48' }
    : { type: 'udp', tag: '' };
  const source = row ? old : initial;
  const binding = fields.editor('server', source, fake ? {} : { basic: '基础', tls: 'TLS', dial: '拨号字段' });
  const { add, get } = binding;
  let updateDetour;

  const type = add(fake ? null : 'basic', 'type', form.ListValue, { choices: fake ? { fakeip: 'fakeip' } : types, empty: false });
  type.readonly = fake;
  fields.nameOption(binding, fake ? null : 'basic', servers, row);

  if (fake) {
    for (const family of [4, 6]) {
      const range = add(null, 'inet' + family + '_range');
      range.datatype = 'cidr' + family;
      // LuCI's cidr validator passes just the prefix length to validate().
      range.validate = (_, prefix) => Number(prefix) <= (family === 4 ? 30 : 126) || '地址段至少需要 4 个地址';
    }
  } else {
    const remote = { type: /^(udp|tcp|tls|quic|https|h3)$/ };
    add('basic', 'prefer_go', form.Flag, { when: { type: 'local' } });
    add('basic', 'neighbor_domain', form.DynamicList, { when: { type: 'local' } });
    const server = add('basic', 'server', form.Value, { when: remote });
    server.rmempty = false;
    const port = add('basic', 'server_port', form.Value, { when: remote, fallback: ports[source.type], parse: fields.uint });
    port.datatype = 'range(1,65535)';
    let previous = source.type;
    type.onchange = (_, sid, next) => {
      const current = port.formvalue(sid);
      if (!current || current === ports[previous]) port.getUIElement(sid).setValue(ports[next] || '');
      previous = next;
    };
    add('basic', 'path', form.Value, { when: { type: http }, fallback: '/dns-query' });
    add('basic', 'headers', form.DynamicList, { when: { type: http }, ...client.headers });
    const endpoint = add('basic', 'endpoint', form.ListValue, { when: { type: 'tailscale' }, choices: Object.fromEntries(tailscale.map(t => [t, t])), fallback: tailscale.length === 1 ? tailscale[0] : '' });
    endpoint.rmempty = false;
    if (!tailscale.length) endpoint.description = '请先在端点配置中添加并启用 Tailscale 端点。';
    for (const key of ['accept_default_resolvers', 'accept_search_domain'])
      add('basic', key, form.Flag, { when: { type: 'tailscale' } });

    client.tlsFields(binding, true);
    updateDetour = client.dialFields(binding, profile, row, { type: dialable });
  }

  function read() {
    const type = get('type');
    const next = binding.read(old, tab => tab === 'basic' || (tab === 'dial' && type === 'tailscale'));
    const tag = get('tag').trim();
    next.tag = tag;
    next.type = type;
    if (updateDetour) updateDetour(next);
    if (fake) {
      if (!row) Object.assign(next, { inet4_range: get('inet4_range') || undefined, inet6_range: get('inet6_range') || undefined });
      if (!next.inet4_range && !next.inet6_range) throw new Error('请至少填写一个 IPv4 或 IPv6 地址段');
    } else if (type === 'local') {
      if (list(next.neighbor_domain).some(s => !s.startsWith('.'))) throw new Error('域名后缀必须以 . 开头，如 .lan');
    } else if (type === 'tailscale') {
      next.endpoint = get('endpoint');
      if (!tailscale.includes(next.endpoint)) throw new Error('请选择已启用的 Tailscale 端点');
      if (active.some(s => s.kind === 'dns_server' && s !== row && s.value.type === 'tailscale' && s.value.endpoint === next.endpoint))
        throw new Error('该端点已绑定其他 Tailscale DNS 服务器');
    } else {
      if (!next.server) throw new Error('请填写 DNS 服务器地址');
      if (!next.detour && !next.domain_resolver && !validation.parseIPv4(next.server) && !validation.parseIPv6(next.server))
        throw new Error('直连域名时，请在「拨号字段」中选择 domain_resolver');
      if (old.type !== type || next.server_port != null || old.server_port != null)
        next.server_port = Number(get('server_port') || ports[type]);
      if (http.test(type) && (old.type !== type || next.path != null || old.path != null))
        next.path = get('path').trim() || '/dns-query';
    }
    if (!encrypted.test(type)) delete next.tls;
    client.checkTls(next, type === 'quic' || type === 'h3', old.tls);
    if (next.domain_resolver && (next.domain_resolver.server || next.domain_resolver) === tag)
      throw new Error('domain_resolver 不能选择当前 DNS 服务器');
    return next;
  }

  const title = (row ? '编辑' : '新增') + (fake ? ' FakeIP 服务器' : ' DNS 服务器');
  return binding.open(title, () => config.save(profile, config.edit('dns_server', row, read(), 'dns_server_' + Date.now())));
}

async function remove(profile, row) {
  const tag = row.value.tag;
  const dns = profile.items.find(s => s.kind === 'dns')?.value;
  const active = profile.items.filter(s => s.kind === 'dns_server' && s.extra.enabled);
  if (!dns?.final && active[0] === row && active[1]?.value.type === 'fakeip')
    return ui.addNotification(null, E('p', {}, '删除后 Fake IP 会排在首位，请先为 dns.final 选择其他服务器。'), 'error');
  await config.checkReferences(profile, row);
  show('删除 DNS 服务器', E('p', {}, ['确定删除「' + tag + '」吗？']),
    () => config.save(profile, { kind: 'dns_server', action: 'delete', id: row.id }), '删除');
}

function address(server, addresses) {
  if (server.type === 'local') return addresses.join(', ') || '系统 DNS';
  if (server.type === 'fakeip') return [server.inet4_range, server.inet6_range].filter(Boolean).join(', ');
  return server.type === 'tailscale' ? server.endpoint : server.server;
}

async function settings(profile) {
  const row = profile.items.find(s => s.kind === 'dns');
  const old = row?.value || { optimistic: true };
  const servers = profile.items.filter(s => s.kind === 'dns_server' && s.extra.enabled && s.value.type !== 'fakeip');
  const names = servers.map(s => s.value.tag);
  const optimistic = old.optimistic;
  const source = {
    ...old,
    optimistic: typeof optimistic === 'object' ? !!optimistic.enabled : !!optimistic,
    optimistic_timeout: optimistic?.timeout
  };
  const binding = fields.editor('dns', source);
  const { add, get, timing, read } = binding;
  const final = add(null, 'final', form.ListValue, { choices: fields.choices(names) });
  final.rmempty = !names.length;
  add(null, 'strategy', form.ListValue, { choices: {
    prefer_ipv4: '优先 IPv4', prefer_ipv6: '优先 IPv6', ipv4_only: '仅 IPv4', ipv6_only: '仅 IPv6'
  } });
  add(null, 'optimistic', form.Flag);
  timing(null, 'optimistic_timeout', 'h', { fallback: '72', title: 'optimistic.timeout' });
  add(null, 'disable_cache', form.Flag);
  add(null, 'disable_expire', form.Flag);
  binding.number(null, 'cache_capacity', { fallback: 0 });
  timing(null, 'timeout', 's', { fallback: '10' });
  add(null, 'reverse_mapping', form.Flag);
  add(null, 'client_subnet').datatype = 'ipaddr';

  return binding.open('DNS 设置', () => {
    if (names.length && !names.includes(get('final'))) throw new Error('请选择已启用的 DNS 服务器');
    const next = read(old);
    const timeout = next.optimistic_timeout;
    if (typeof optimistic === 'object' || timeout) {
      next.optimistic = { ...(typeof optimistic === 'object' ? optimistic : {}), enabled: get('optimistic') === '1' };
      if (!get('optimistic_timeout').trim() || timeout === '72h') delete next.optimistic.timeout;
      else if (timeout) next.optimistic.timeout = timeout;
    }
    delete next.optimistic_timeout;
    return config.save(profile, config.edit('dns', row, next));
  });
}

function panel(profile, addresses) {
  const map = controls.profileMap(profile);
  const servers = profile.items.filter(row => row.kind === 'dns_server');
  const columns = [
    ['名称', s => s.value.tag || s.id],
    ['类型', s => types[s.value.type] || s.value.type],
    ['服务器', s => address(s.value, addresses) || '—']
  ];
  const edit = row => button(_('Edit'), () => editor(profile, row));
  controls.header(map, actions(button('DNS 设置', () => settings(profile), 'edit', map.readonly)));
  grid(map, 'servers', 'DNS 服务器', servers.filter(s => s.value.type !== 'fakeip'), columns,
    row => [edit(row), button(_('Delete'), () => remove(profile, row), 'remove')],
    () => actions(button(_('Add'), () => editor(profile), 'add')));
  const builtin = servers.filter(s => s.value.type === 'fakeip');
  grid(map, 'builtin', '内置 DNS 服务器', builtin, columns, row => [edit(row)],
    builtin.length ? null : () => actions(button('添加 FakeIP 服务器', () => editor(profile, null, true), 'add')));
  rules.sections(map, profile);
  return { map };
}

return baseclass.extend({ panel });
