'use strict';
'require baseclass';
'require form';
'require rpc';
'require ui';
'require validation';
'require hako.profile as profiles';
'require hako.fields as fields';
'require hako.client as client';

const types = { local: 'Local', udp: 'UDP', tcp: 'TCP', tls: 'TLS', quic: 'QUIC', https: 'HTTPS', h3: 'HTTP/3', tailscale: 'Tailscale' };
const ports = { udp: '53', tcp: '53', tls: '853', quic: '853', https: '443', h3: '443' };
const encrypted = /^(tls|quic|https|h3)$/;
const http = /^(https|h3)$/;
const dialable = /^(local|udp|tcp|tls|quic|https|h3)$/;
const { list, show } = fields;
const references = rpc.declare({
  object: 'luci.hako', method: 'config_references', params: ['kind', 'tag'], reject: true
});

function editor(profile, row, fake = row?.value.type === 'fakeip') {
  const servers = profile.items.filter(s => s.kind === 'dns_server');
  const active = profile.items.filter(s => s.extra.enabled);
  const endpoints = client.endpoints(profile);
  const tailscale = endpoints.filter(e => e.type === 'tailscale').map(e => e.tag);
  const old = row?.value || {};
  const initial = fake ? { type: 'fakeip', tag: 'Fake IP', inet4_range: '198.18.0.0/15', inet6_range: '2001:2::/48' }
    : { type: 'udp', tag: '' };
  const source = row ? old : initial;
  const map = new form.JSONMap({ server: {} });
  const section = map.section(form.NamedSection, 'server', 'server');
  const binding = fields.bind(map, section, source);
  const { add, get } = binding;
  let updateDetour;
  if (!fake) {
    section.tab('basic', '基础');
    section.tab('tls', 'TLS');
    section.tab('dial', '拨号字段');
  }

  const type = add(fake ? null : 'basic', 'type', form.ListValue, null, fake ? { fakeip: 'fakeip' } : types);
  type.readonly = fake;
  const tag = add(fake ? null : 'basic', 'tag');
  tag.rmempty = false;
  tag.validate = (_, value) => {
    if (!value.trim()) return '请填写 DNS 服务器名称';
    return servers.some(s => s !== row && s.value.tag === value.trim()) ? '该名称已被使用' : true;
  };

  if (fake) {
    for (const family of [4, 6]) {
      const range = add(null, 'inet' + family + '_range');
      range.datatype = 'cidr' + family;
      // LuCI's cidr validator passes just the prefix length to validate().
      range.validate = (_, prefix) => Number(prefix) <= (family === 4 ? 30 : 126) || '地址段至少需要 4 个地址';
    }
  } else {
    const remote = { type: /^(udp|tcp|tls|quic|https|h3)$/ };
    add('basic', 'prefer_go', form.Flag, { type: 'local' });
    add('basic', 'neighbor_domain', form.DynamicList, { type: 'local' });
    const server = add('basic', 'server', form.Value, remote);
    server.rmempty = false;
    const port = add('basic', 'server_port', form.Value, remote, null, ports[source.type]);
    port.datatype = 'range(1,65535)';
    let previous = source.type;
    type.onchange = (_, sid, next) => {
      const current = port.formvalue(sid);
      if (!current || current === ports[previous]) port.getUIElement(sid).setValue(ports[next] || '');
      previous = next;
    };
    add('basic', 'path', form.Value, { type: http }, null, '/dns-query');
    add('basic', 'headers', form.DynamicList, { type: http });
    const endpoint = add('basic', 'endpoint', form.ListValue, { type: 'tailscale' },
      Object.fromEntries(tailscale.map(t => [t, t])), tailscale.length === 1 ? tailscale[0] : '');
    endpoint.rmempty = false;
    if (!tailscale.length) endpoint.description = '请先在端点配置中添加并启用 Tailscale 端点。';
    for (const key of ['accept_default_resolvers', 'accept_search_domain'])
      add('basic', key, form.Flag, { type: 'tailscale' });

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
    client.checkTls(next, type === 'quic' || type === 'h3');
    if (next.domain_resolver && (next.domain_resolver.server || next.domain_resolver) === tag)
      throw new Error('domain_resolver 不能选择当前 DNS 服务器');
    return next;
  }

  return map.render().then(node => {
    const title = (row ? '编辑' : '新增') + (fake ? ' FakeIP 服务器' : ' DNS 服务器');
    show(title, node, async () => {
      map.checkDepends();
      await map.parse();
      const next = read();
      return profiles.save(profile, profiles.edit('dns_server', row, next, 'dns_server_' + Date.now()));
    });
  });
}

return baseclass.extend({
  types,
  open: editor,

  async remove(profile, row) {
    const tag = row.value.tag;
    const dns = profile.items.find(s => s.kind === 'dns')?.value;
    const active = profile.items.filter(s => s.kind === 'dns_server' && s.extra.enabled);
    if (!dns?.final && active[0] === row && active[1]?.value.type === 'fakeip')
      return ui.addNotification(null, E('p', {}, '删除后 Fake IP 会排在首位，请先为 dns.final 选择其他服务器。'), 'error');
    const result = await references('dns_server', tag);
    const users = (result.references || []).filter(r => r.profile === profile.name);
    if (users.length) {
      const names = [...new Set(users.map(r => r.source + '.' + r.field))];
      return ui.addNotification(null, E('p', {}, ['请先修改引用此服务器的配置：' + names.join('、')]), 'error');
    }
    show('删除 DNS 服务器', E('p', {}, ['确定删除「' + tag + '」吗？']), async () => {
      await profiles.save(profile, { kind: 'dns_server', action: 'delete', id: row.id });
      return true;
    }, '删除');
  }
});
