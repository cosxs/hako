'use strict';
'require view';
'require form';
'require rpc';
'require ui';
'require hako.profile as profiles';
'require hako.dns as editor';
'require hako.fields as fields';
'require hako.rules as rules';

const upstream = rpc.declare({ object: 'luci.hako', method: 'upstream_dns', expect: { addresses: [] } });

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
  const map = new form.JSONMap({ dns: {} });
  const section = map.section(form.NamedSection, 'dns', 'dns');
  const { add, get, timing, read } = fields.bind(map, section, source);
  const final = add(null, 'final', form.ListValue, null, fields.choices(names));
  final.rmempty = !names.length;
  add(null, 'strategy', form.ListValue, null, {
    prefer_ipv4: '优先 IPv4', prefer_ipv6: '优先 IPv6', ipv4_only: '仅 IPv4', ipv6_only: '仅 IPv6'
  });
  add(null, 'optimistic', form.Flag);
  timing(null, 'optimistic_timeout', 'h', '72', 'optimistic.timeout');
  add(null, 'disable_cache', form.Flag);
  add(null, 'disable_expire', form.Flag);
  add(null, 'cache_capacity', form.Value, null, null, 0).datatype = 'range(0,4294967295)';
  timing(null, 'timeout', 's', '10');
  add(null, 'reverse_mapping', form.Flag);
  add(null, 'client_subnet').datatype = 'ipaddr';

  fields.show('DNS 设置', await map.render(), async () => {
    await map.parse();
    if (names.length && !names.includes(get('final'))) throw new Error('请选择已启用的 DNS 服务器');
    const next = read(old);
    const timeout = next.optimistic_timeout;
    if (typeof optimistic === 'object' || timeout) {
      next.optimistic = { ...(typeof optimistic === 'object' ? optimistic : {}), enabled: get('optimistic') === '1' };
      if (!get('optimistic_timeout').trim() || timeout === '72h') delete next.optimistic.timeout;
      else if (timeout) next.optimistic.timeout = timeout;
    }
    delete next.optimistic_timeout;
    return profiles.save(profile, profiles.edit('dns', row, next));
  });
}

return view.extend({
  load() {
    return Promise.all([profiles.read(), L.resolveDefault(upstream(), [])]);
  },

  async render([profile, addresses]) {
    const servers = profile.items.filter(row => row.kind === 'dns_server');
    const data = { servers: [], builtin: [] };
    for (const { id, value } of servers) {
      const group = value.type === 'fakeip' ? data.builtin : data.servers;
      group.push({ '.name': id, tag: value.tag || id, type: editor.types[value.type] || value.type,
        address: address(value, addresses) || '—' });
    }

    const map = new form.JSONMap(data, 'Hako · 内核设置');
    const grid = (key, title) => {
      const section = map.section(form.GridSection, key, title);
      section.anonymous = true;
      section.option(form.DummyValue, 'tag', '名称');
      section.option(form.DummyValue, 'type', '类型');
      section.option(form.DummyValue, 'address', '服务器');
      section.renderMoreOptionsModal = id => editor.open(profile, servers.find(s => s.id === id));
      return section;
    };

    const list = grid('servers', 'DNS 服务器');
    list.addremove = true;
    list.handleAdd = () => editor.open(profile);
    list.handleRemove = id => editor.remove(profile, servers.find(s => s.id === id));

    const builtin = grid('builtin', '内置 DNS 服务器');
    if (!data.builtin.length) {
      builtin.addremove = true;
      builtin.addbtntitle = '添加 FakeIP 服务器';
      builtin.handleAdd = () => editor.open(profile, null, true);
    }

    rules.sections(map, profile);
    const node = await map.render();
    const tools = E('div', { class: 'cbi-section-create' }, [
      E('button', { class: 'btn cbi-button cbi-button-edit', click: ui.createHandlerFn(this, () => settings(profile)) }, 'DNS 设置')
    ]);
    node.querySelector('h2').after(tools);
    return node;
  },

  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
