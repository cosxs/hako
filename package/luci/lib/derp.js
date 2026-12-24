'use strict';
'require baseclass';
'require form';
'require hako.client as client';
'require hako.config as config';
'require hako.form as fields';
'require hako.http-clients as http';
'require hako.network as net';
'require hako.ui as controls';

const { button, actions, grid, show } = controls;
const { list, choices } = fields;
const kind = 'service';
const port = { min: 1, max: 65535 };
const httpURL = value => /^https?:\/\/[^/\s?#]+[^\s]*$/i.test(value);

function serverTLS(b) {
  const { add } = b;
  const tls = b.group('tls', 'tls');
  add(tls, 'enabled', form.Flag).readonly = true;
  add(tls, 'server_name');
  add(tls, 'certificate_path');
  add(tls, 'key_path');
  if (typeof b.source.tls.certificate_provider !== 'object') add(tls, 'certificate_provider');
  add(tls, 'insecure', form.Flag);
  add(tls, 'alpn', form.DynamicList);
  for (const key of ['min_version', 'max_version'])
    add(tls, key, form.ListValue, { choices: choices(['1.0', '1.1', '1.2', '1.3']) });
  add(tls, 'handshake_timeout', form.Value, { parse: fields.time });
  for (const key of ['cipher_suites', 'curve_preferences']) add(tls, key, form.DynamicList);
  for (const key of ['kernel_tx', 'kernel_rx']) add(tls, key, form.Flag);
  for (const key of ['certificate', 'key']) add(tls, key, form.TextValue);
  add(tls, 'client_authentication', form.ListValue, {
    choices: choices(['no', 'request', 'require-any', 'verify-if-given', 'require-and-verify'])
  });
  for (const key of ['client_certificate_path', 'client_certificate_sha256', 'client_certificate_public_key_sha256'])
    add(tls, key, form.DynamicList);
  add(tls, 'client_certificate', form.TextValue);

  const ech = b.group('tls', 'tls.ech');
  add(ech, 'enabled', form.Flag);
  add(ech, 'key_path');
  add(ech, 'key', form.TextValue);
}

function verifyURL(id, value, profile) {
  const old = typeof value === 'string' ? { url: value } : value;
  const b = fields.editor(id, old, { basic: '基础', tls: 'TLS', dial: '拨号字段' });
  const url = b.add('basic', 'url');
  url.rmempty = false;
  url.validate = (_, v) => httpURL(v.trim()) || '请填写有效的 HTTP 或 HTTPS 地址';
  const clients = profile.items.filter(s => s.kind === 'http_client' && s.extra.enabled);
  b.add('basic', 'tag', form.ListValue, { choices: choices(clients.map(s => s.value.tag)) });
  b.add('basic', 'engine', form.ListValue, { choices: choices(['go', 'apple']) });
  const read = http.transportFields(b, profile, null, true);
  b.value = () => {
    const next = read();
    return Object.keys(next).length === 1 && (typeof value === 'string' || !old.url) ? next.url : next;
  };
  return b;
}

function meshPeer(id, old, profile) {
  const b = fields.editor(id, old, { basic: '基础', tls: 'TLS', dial: '拨号字段' });
  const server = b.add('basic', 'server');
  server.datatype = 'host';
  server.rmempty = false;
  b.number('basic', 'server_port', port).rmempty = false;
  b.add('basic', 'host');
  client.tlsFields(b, false, 'stream');
  const dial = client.dialFields(b, profile);
  b.value = () => {
    const next = b.read(old);
    client.checkTls(next, false, old.tls);
    dial(next);
    return next;
  };
  return b;
}

function stunOptions(value) {
  return typeof value === 'number' ? { enabled: true, listen_port: value } : value;
}

async function edit(profile, item) {
  const old = item?.value || { type: 'derp' };
  const source = { ...old, tls: { ...old.tls, enabled: true } };
  if (old.stun != null) source.stun = stunOptions(old.stun);
  const b = fields.editor('derp', source, {
    basic: '基础', listen: '监听字段', tls: 'TLS', verify: '客户端验证', mesh: '组网', stun: 'STUN'
  });
  const { add, number } = b;
  add('basic', 'tag');
  const listen = add('basic', 'listen');
  listen.datatype = 'ipaddr';
  listen.rmempty = false;
  number('basic', 'listen_port', port).rmempty = false;
  const path = add('basic', 'config_path');
  path.rmempty = false;
  path.placeholder = '/etc/hako/derper.key';
  const home = add('basic', 'home');
  home.placeholder = 'blank 或 HTTP(S) 地址';
  home.validate = (_, v) => !v || v === 'blank' || httpURL(v) || '请留空、填写 blank 或 HTTP(S) 地址';
  net.listener(b);
  serverTLS(b);

  const endpoints = client.endpoints(profile).filter(v => v.type === 'tailscale');
  const inbounds = profile.items.filter(s => s.kind === 'inbound' && s.extra.enabled && s.value.type === 'tailcat');
  add('verify', 'verify_client_endpoint', form.MultiValue, { choices: choices(endpoints.map(v => v.tag)) });
  add('verify', 'verify_client_inbound', form.MultiValue, { choices: choices(inbounds.map(s => s.value.tag)) });
  add('verify', 'verify_client_key', form.DynamicList);
  const urls = await fields.collection(b, 'verify', 'verify_client_url', '验证地址', list(old.verify_client_url),
    (id, value) => verifyURL(id, value, profile), {
      title: 'verify_client_url',
      describe: value => { try { return new URL(value.url || value).host; } catch { return ''; } }
    });
  add('mesh', 'mesh_psk').password = true;
  add('mesh', 'mesh_psk_file');
  const peers = await fields.collection(b, 'mesh', 'mesh_with', '组网服务器', list(old.mesh_with),
    (id, value) => meshPeer(id, value, profile), { title: 'mesh_with', describe: v => v.server });

  const stun = b.group('stun', 'stun');
  add(stun, 'enabled', form.Flag);
  add(stun, 'listen', form.Value, { fallback: '::' }).datatype = 'ipaddr';
  number(stun, 'listen_port', { ...port, fallback: '3478' });
  net.listener(b, false, stun);

  return b.open(item ? '编辑 DERP 服务' : '添加 DERP 服务', async () => {
    const next = b.read(source);
    const tls = next.tls;
    if (!next.config_path) throw new Error('请填写 config_path');
    if (!tls.insecure && !tls.certificate_provider && !tls.acme && !tls.reality?.enabled &&
        (!(tls.certificate_path || tls.certificate) || !(tls.key_path || tls.key)))
      throw new Error('请在 TLS 中配置服务端证书和私钥');
    if (Number(tls.min_version) > Number(tls.max_version)) throw new Error('最高 TLS 版本不能低于最低版本');
    if (typeof old.stun === 'number' && fields.same(next.stun, source.stun)) next.stun = old.stun;
    for (const [key, read] of [['verify_client_url', urls], ['mesh_with', peers]]) {
      const entries = await read();
      if (fields.same(entries, list(old[key]))) continue;
      if (entries.length) next[key] = entries;
      else delete next[key];
    }
    if (list(next.mesh_with).length && !next.mesh_psk && !next.mesh_psk_file)
      throw new Error('组网需要填写 mesh_psk 或 mesh_psk_file');
    return config.save(profile, config.edit(kind, item, next, 'derp_' + Date.now()));
  });
}

function address(host, port) {
  return (host.includes(':') ? '[' + host + ']' : host) + ':' + port;
}

function panel(profile) {
  const map = controls.profileMap(profile);
  const rows = profile.items.filter(s => s.kind === kind && s.value.type === 'derp');
  const listen = ({ value }) => address(value.listen || '127.0.0.1', value.listen_port || '—');
  function remove(row) {
    show('删除 DERP 服务', E('p', {}, ['确定删除「' + (row.value.tag || listen(row)) + '」吗？']),
      () => config.save(profile, { kind, action: 'delete', id: row.id }), '删除');
  }
  grid(map, 'derp', 'DERP', rows, [
    ['名称', row => row.value.tag || '—'], ['地址', listen],
    ['STUN', row => {
      const stun = stunOptions(row.value.stun);
      return stun?.enabled ? address(stun.listen || '::', stun.listen_port || 3478) : '—';
    }],
    ['状态', row => row.extra.enabled ? '启用' : '停用']
  ], row => [
    button('编辑', () => edit(profile, row)),
    button(row.extra.enabled ? '停用' : '启用', () =>
      config.save(profile, { kind, action: 'set', id: row.id, extra: { enabled: !row.extra.enabled } }), 'neutral'),
    button('删除', () => remove(row), 'remove')
  ], () => actions(button('添加 DERP 服务', () => edit(profile), 'add')));
  return { map };
}

return baseclass.extend({ panel });
