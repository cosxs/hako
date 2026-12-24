'use strict';
'require view';
'require form';
'require hako.api as api';
'require hako.dns as editor';
'require hako.form as fields';
'require hako.dns-rules as rules';
'require hako.config as config';
'require hako.ui as controls';

const { button, actions, grid } = controls;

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

return view.extend({
  load() {
    return Promise.all([config.read(), L.resolveDefault(api.call('upstream_dns'), {})]);
  },

  render([profile, { addresses = [] }]) {
    const map = controls.profileMap(profile, 'Hako · 内核设置');
    const servers = profile.items.filter(row => row.kind === 'dns_server');
    const columns = [
      ['名称', s => s.value.tag || s.id],
      ['类型', s => editor.types[s.value.type] || s.value.type],
      ['服务器', s => address(s.value, addresses) || '—']
    ];
    const edit = row => button(_('Edit'), () => editor.open(profile, row));
    controls.header(map, actions(button('DNS 设置', () => settings(profile), 'edit', map.readonly)));
    grid(map, 'servers', 'DNS 服务器', servers.filter(s => s.value.type !== 'fakeip'), columns,
      row => [edit(row), button(_('Delete'), () => editor.remove(profile, row), 'remove')],
      () => actions(button(_('Add'), () => editor.open(profile), 'add')));
    const builtin = servers.filter(s => s.value.type === 'fakeip');
    grid(map, 'builtin', '内置 DNS 服务器', builtin, columns, row => [edit(row)],
      builtin.length ? null : () => actions(button('添加 FakeIP 服务器', () => editor.open(profile, null, true), 'add')));
    rules.sections(map, profile);
    return map.render();
  },

  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
